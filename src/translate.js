// Translation: free translators (Google/Bing via ST server), AI requests and prompts,
// links between entries, and the checks shown on results.
import { AI_SYSTEM, DEFAULT_RULES, SELF_CHECK, TARGET_RULES, langEn } from './constants.js';
import { makePlan, rateDelay, scheduleChunks } from './parallel.js';
import { snippetConfig, snippetOf } from './snippet.js';
import { clampInt, cleanResult, ctx, entryText, entryTitle, getSettings, isRegexKey, norm, normLoose, scriptOf, waitForRequest, speed } from './core.js';

export const ENTRY_RULE = Symbol('translation rule');

// A local entry suffix distinguishes homonyms. Never include it in a request.
export const sourceText = id => id.split('\0')[0];

// ---------- free translation (Google / Bing via ST server) ----------
async function freeTranslateOne(provider, text, lang) {
    const res = await fetch(`/api/translate/${provider}`, {
        method: 'POST',
        headers: ctx().getRequestHeaders(),
        body: JSON.stringify({ text, lang }),
    });
    if (!res.ok) throw new Error(`${provider === 'bing' ? 'Bing' : 'Google'} 번역 실패 (HTTP ${res.status}) — 너무 빨리 보냈을 수 있어요. 설정 탭에서 딜레이를 늘려 보세요.`);
    return await res.text();
}

/**
 * Translates many short texts with few requests: newline-joined batches, per-item fallback only when
 * the line count doesn't match. Waits between requests; on an error waits longer and retries once,
 * then gives up (no hammering). Writes into `out` (Map text → [result]) so partial results survive.
 */
export async function freeTranslate(provider, texts, lang, progress, isCancelled, out = new Map()) {
    const batch = speed('freeBatch');
    const delay = speed('freeDelay');
    const chunks = [];
    let cur = [], len = 0;
    for (const t of texts) {
        if (cur.length && (len + t.length > 1500 || cur.length >= batch)) { chunks.push(cur); cur = []; len = 0; }
        cur.push(t); len += t.length + 1;
    }
    if (cur.length) chunks.push(cur);

    let first = true;
    const call = async (text, terms) => {
        if (!first) await waitForRequest(delay, isCancelled);
        if (isCancelled()) throw new Error('중지');
        first = false;
        try {
            return await freeTranslateOne(provider, text, lang);
        } catch (e) {
            console.warn('[WIKT] request failed, retrying once', e);
            await waitForRequest(Math.max(3000, delay * 4), isCancelled);
            if (isCancelled()) throw e;
            try { return await freeTranslateOne(provider, text, lang); }
            catch (error) {
                out.issues = new Map(terms.map(t => [t, { reason: requestReason(error) }]));
                throw error;
            }
        }
    };

    for (const chunk of chunks) {
        if (isCancelled()) break;
        if (chunk.length === 1) {
            out.set(chunk[0], [await call(chunk[0], chunk)]);
        } else {
            const lines = (await call(chunk.join('\n'), chunk)).split(/\r?\n/).filter((l) => l.trim() !== '');
            if (lines.length === chunk.length) {
                chunk.forEach((t, i) => out.set(t, [lines[i]]));
            } else {
                for (const t of chunk) {
                    if (isCancelled()) break;
                    out.set(t, [await call(t, [t])]);
                }
            }
        }
        progress(chunk.length);
    }
    return out;
}

/** need: Map(lang → Map(text → entry)); fills out: Map(`${lang}\0${text}` → string[]) */
export async function freeTranslateNeed(provider, need, progress, isCancelled, out = new Map()) {
    for (const [l, m] of need) {
        const texts = [...new Set([...m.keys()].map(sourceText))];
        if (!texts.length || isCancelled()) continue;
        const part = new Map();
        try {
            await freeTranslate(provider, texts, l, progress, isCancelled, part);
        } finally {
            for (const id of m.keys()) {
                const v = part.get(sourceText(id));
                if (v) out.set(`${l}\0${id}`, v);
                else if (part.issues?.has(sourceText(id))) {
                    (out.issues ??= new Map()).set(l + '\0' + id, part.issues.get(sourceText(id)));
                }
            }
        }
    }
    return out;
}

// ---------- AI ----------
export function getProfiles() {
    try {
        return ctx().ConnectionManagerRequestService?.getSupportedProfiles?.() ?? [];
    } catch {
        return []; // Connection Manager disabled
    }
}

/** Sends one request to the chosen connection profile, or the current connection when none is set. */
async function callAI(userPrompt, maxTokens, system = AI_SYSTEM, profileId = getSettings().aiProfile) {
    const c = ctx();
    if (profileId) {
        const profile = getProfiles().find((p) => p.id === profileId);
        if (!profile) throw new Error('선택한 연결 프로필을 찾지 못했어요. 설정 탭에서 프로필을 다시 골라 주세요.');
        const res = await c.ConnectionManagerRequestService.sendRequest(
            profileId,
            [{ role: 'system', content: system }, { role: 'user', content: userPrompt }],
            maxTokens,
            { stream: false, extractData: true, includePreset: true, includeInstruct: true },
        );
        return typeof res === 'string' ? res : String(res?.content ?? '');
    }
    if (!c.generateRaw) {
        const { generateRaw } = await import('/script.js');
        return String(await generateRaw(userPrompt, undefined, false, false, system, maxTokens) ?? '');
    }
    return String(await c.generateRaw({ prompt: userPrompt, systemPrompt: system, responseLength: maxTokens }) ?? '');
}

function parseJsonLoose(s) {
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('AI 응답에서 JSON을 찾지 못했어요');
    return JSON.parse(s.slice(a, b + 1));
}

export async function callAIJson(prompt, maxTokens, system, profileId, capture) {
    const raw = await callAI(prompt, maxTokens, system, profileId);
    capture?.(raw);
    try { return parseJsonLoose(raw); }
    catch {
        const error = new Error('AI 응답 형식을 확인할 수 없어요.');
        error.issue = !raw.trim() ? '빈 응답' : raw.includes('{') && !raw.trimEnd().endsWith('}') ? '응답 잘림 의심' : 'JSON 오류';
        throw error;
    }
}

/** Entry content sent with AI translation, per the "보낼 정보" choice ('' for keywords only). `mode` overrides the setting. */
function entryContext(e, mode, options) {
    if (mode === 'keywords') return '';
    const text = entryText(e);
    if (!text) return '';
    if (mode === 'snippet') return snippetOf(text, options?.snippet);
    if (options?.splitFull ?? getSettings().splitFull) return text;
    // full: cap so a single giant entry still fits into one request
    const cap = options?.cap ?? Math.max(1000, speed('aiChunkChars') - 2000);
    return text.length > cap ? `${text.slice(0, cap)} …(이하 생략)` : text;
}

// ---------- links between entries ----------
const byIndeg = (link, uidOf) => (a, b) => (link.indeg.get(String(uidOf(b))) || 0) - (link.indeg.get(String(uidOf(a))) || 0);
const plainKeys = (e) => (e.key || []).filter((k) => !isRegexKey(k));

/**
 * Entry relations for "연결 고려": entry A links to B when one of B's keywords appears in A's title/content.
 * Also builds a compact overview of the whole book and keeps translations decided so far,
 * so later requests stay consistent with earlier ones (화산파 → 华山派 before 예시 "화산파의 제자").
 */
export function makeLinkContext(entries) {
    const s = getSettings();
    const byUid = new Map(entries.map((e) => [String(e.uid), e]));
    // keywords grouped by their first two characters, so each entry's text is read once
    // instead of once per keyword of the whole book (a 1000-entry book took seconds and froze the window)
    const keyIndex = new Map(); // first 2 chars → [{ uid, n }]
    for (const e of entries) {
        for (const k of plainKeys(e)) {
            const n = norm(k);
            if (n.length < 2) continue;
            const head = n.slice(0, 2);
            if (!keyIndex.has(head)) keyIndex.set(head, []);
            keyIndex.get(head).push({ uid: String(e.uid), n });
        }
    }
    const links = new Map();
    const indeg = new Map();
    for (const e of entries) {
        const hay = norm(`${e.comment || ''}\n${e.content || ''}`);
        const self = String(e.uid);
        const set = new Set();
        for (let i = 0; i < hay.length - 1; i++) {
            const cands = keyIndex.get(hay.slice(i, i + 2));
            if (!cands) continue;
            for (const { uid, n } of cands) if (uid !== self && !set.has(uid) && hay.startsWith(n, i)) set.add(uid);
        }
        links.set(String(e.uid), set);
        for (const u of set) indeg.set(u, (indeg.get(u) || 0) + 1);
    }
    const link = { byUid, links, indeg, overview: '', decided: new Map() /* keyword → Map(lang → [t]) */ };
    const cap = clampInt(s.overviewChars, 500, 50000, 4000);
    let overview = '';
    for (const e of [...entries].sort(byIndeg(link, (x) => x.uid))) {
        const keys = plainKeys(e);
        if (!keys.length) continue;
        const line = `- ${entryTitle(e).slice(0, 40)}: ${keys.join(', ')}\n`;
        if (overview.length + line.length > cap) { overview += '- …(이하 생략)\n'; break; }
        overview += line;
    }
    link.overview = overview.trim();
    return link;
}

/** Related-entry lines for one entry: what it mentions, with translations already decided. */
function relatedLines(entry, link, langs) {
    const out = [];
    for (const uid of [...(link.links.get(String(entry.uid)) || [])].slice(0, 8)) {
        const re = link.byUid.get(uid);
        if (!re) continue;
        const keys = plainKeys(re);
        const dec = [];
        for (const l of langs) {
            const ts = [...new Set(keys.flatMap((k) => link.decided.get(k)?.get(l) || []))];
            if (ts.length) dec.push(`${l}: ${ts.join(', ')}`);
        }
        out.push(`  · ${entryTitle(re).slice(0, 40)} [${keys.join(', ')}]${dec.length ? ` → ${dec.join(' / ')}` : ''}`);
    }
    return out;
}

/** Every proposed keyword of result rows ({adds: {field: [a]}}). */
export function* eachAdd(rows) {
    for (const r of rows) for (const adds of Object.values(r.adds)) yield* adds;
}

/**
 * Consistency check across the whole result (free): when a keyword contains another one
 * (화산파 ⊃ 화산), the longer one's translation should contain the shorter one's (华山派 ⊃ 华山).
 * Both sides get flagged, since either could be the wrong one.
 */
export function markInconsistent(rows, results, langs) {
    // Index by script and prefix, then compare only possible substrings.
    const list = [...new Set([...eachAdd(rows)].map((a) => a.src))]
        .map((x) => ({ x, n: norm(x), sc: scriptOf(x) })).filter((o) => o.n.length >= 2);
    const tr = (src, l) => (results.get(`${l}\0${src}`) || []).map(cleanResult).filter(Boolean);
    const issues = new Map(); // `${src}\0${lang}` → [messages]
    const add = (src, l, msg) => { const k = `${src}\0${l}`; if (!issues.has(k)) issues.set(k, []); issues.get(k).push(msg); };
    const index = new Map();
    for (const item of list) {
        const key = item.sc + item.n.slice(0, 2);
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(item);
    }
    for (const { x: long, n: ln, sc } of list) {
        const candidates = new Set();
        for (let i = 0; i < ln.length - 1; i++) {
            for (const item of index.get(sc + ln.slice(i, i + 2)) || []) candidates.add(item);
        }
        for (const { x: short, n: sn, sc: ssc } of candidates) {
            if (short === long || ssc !== sc || sn.length >= ln.length || !ln.includes(sn)) continue;
            for (const l of langs) {
                const tl = tr(long, l), ts = tr(short, l);
                if (!tl.length || !ts.length) continue;
                if (tl.some((x) => ts.some((y) => norm(x).includes(norm(y))))) continue;
                add(long, l, `"${short}" → ${ts.join('/')} 와 안 맞아요`);
                add(short, l, `"${long}" → ${tl.join('/')} 와 안 맞아요`);
            }
        }
    }
    for (const a of eachAdd(rows)) {
        const msgs = issues.get(`${a.src}\0${a.lang}`);
        a.mismatch = msgs ? msgs.slice(0, 2).join(', ') : undefined;
    }
}

// Different readings can be legitimate. Show the alternatives for review without replacing them.
export function markVariants(rows) {
    const groups = new Map();
    for (const row of rows) for (const a of eachAdd([row])) {
        delete a.variant;
        if (a.alias || !a.lang) continue;
        const key = a.lang + '\0' + norm(a.src);
        if (!groups.has(key)) groups.set(key, new Map());
        const entries = groups.get(key);
        if (!entries.has(row.uid)) entries.set(row.uid, []);
        entries.get(row.uid).push(a);
    }
    for (const entries of groups.values()) {
        if (entries.size < 2) continue;
        const terms = new Map();
        for (const adds of entries.values()) for (const a of adds) terms.set(norm(a.t), a.t);
        if (terms.size < 2) continue;
        for (const adds of entries.values()) {
            const local = new Set(adds.map(a => norm(a.t)));
            if (local.size === terms.size) continue;
            const other = [];
            for (const [key, text] of terms) {
                if (!local.has(key)) other.push(text);
                if (other.length >= 2) break;
            }
            for (const a of adds) a.variant = other.join(' / ');
        }
    }
}

export const backOk = (a) => a.back != null && normLoose(a.back) === normLoose(a.src);
export const cmpOk = (a) => a.alt != null && a.alt.some((x) => norm(x) === norm(a.t));
// Cross-check beats back-translation: if both methods agree, a mismatching back-translation
// (e.g. romanized names like Cheongmyeong → 清明 → Qingming) is not a warning.
export function isSuspicious(a) {
    if (a.alias) return false; // written as-is in the entry content
    if ((a.mismatch || a.variant) && a.orig == null) return true; // compound/short keyword translations disagree
    if (a.alt != null) return !cmpOk(a);
    if (a.orig != null) return false;
    if (a.unsure) return true;
    return a.back != null && !backOk(a);
}

/** Groups need-map keywords by entry and splits them into request-sized chunks (by keyword count and size). */
// Split locally. Only bounded excerpts for the current numbered terms enter the prompt.
export function rosterLookup(content) {
    const parts = String(content || '').split(/[\r\n;；,，]+/u).map(s => s.trim()).filter(Boolean);
    const cache = new Map();
    function match(term) {
        const key = norm(sourceText(term));
        if (cache.has(key)) return cache.get(key);
        if ([...key].length < 2 || isRegexKey(key)) return '';
        const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('(?<![\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'iu');
        let result = '';
        for (const part of parts) {
            const at = part.search(re);
            if (at < 0) continue;
            const start = Math.max(0, at - 32);
            const offset = /[\uDC00-\uDFFF]/.test(part[start]) ? start + 1 : start;
            result = Array.from(part.slice(offset, offset + 240)).slice(0, 120).join('');
            break;
        }
        cache.set(key, result);
        return result;
    }
    return texts => {
        const found = new Set();
        for (const t of texts) {
            const line = match(t);
            if (line) found.add(line);
            if (found.size === 2) break;
        }
        return [...found].join(' / ');
    };
}

// Keep retries separate by missing languages and previous batch size.
// A successful target language must not become a translation target again.
export function buildAIChunks(need, link = null, mode = undefined, lookup = null, retrySizes = null, limit = speed('aiBatch')) {
    if (retrySizes) {
        const buckets = new Map();
        const terms = new Set();
        for (const words of need.values()) for (const t of words.keys()) terms.add(t);
        for (const t of terms) {
            const langs = [...need.keys()].filter(l => need.get(l).has(t));
            const size = Math.min(limit, ...langs.map(l => Math.max(1, Math.floor((retrySizes.get(l + '\0' + t) || limit) / 2))));
            const key = size + ':' + langs.join(',');
            if (!buckets.has(key)) buckets.set(key, { size, langs, subset: new Map(langs.map(l => [l, new Map()])) });
            const { subset } = buckets.get(key);
            for (const l of langs) subset.get(l).set(t, need.get(l).get(t));
        }
        return [...buckets.values()].flatMap(({ size, langs, subset }) =>
            buildAIChunks(subset, link, mode, lookup, null, size).map(chunk => Object.assign(chunk, { langs })));
    }
    const maxChars = speed('aiChunkChars');
    const s = getSettings();
    mode ??= s.aiContext;
    const cap = Math.max(1000, maxChars - 2000);
    const options = { cap, splitFull: s.splitFull, snippet: mode === 'snippet' ? snippetConfig(s) : null };
    const byText = new Map(); // text → entry (first one wins)
    for (const m of need.values()) for (const [t, e] of m) if (!byText.has(t)) byText.set(t, e);
    const groups = new Map(); // uid → {entry, texts}
    for (const [t, e] of byText) {
        if (!groups.has(e.uid)) groups.set(e.uid, { entry: e, texts: [] });
        groups.get(e.uid).texts.push(t);
    }
    const chunks = [];
    let cur = [], n = 0, size = 0;
    // with links: translate the most-referenced entries first, so others can reuse their translations
    const ordered = [...groups.values()];
    if (link) ordered.sort(byIndeg(link, (g) => g.entry.uid));
    const budget = link ? Math.max(2000, maxChars - link.overview.length) : maxChars;
    for (const g of ordered) {
        const content = entryContext(g.entry, mode, options);
        const ctxSize = content.length + (g.entry[ENTRY_RULE]?.length || 0) + 200 + (link ? 120 * Math.min(8, link.links.get(String(g.entry.uid))?.size || 0) : 0);
        // keep an entry's keywords together, but never let one huge entry blow past the limit
        for (let i = 0; i < g.texts.length; i += limit) {
            const piece = { entry: g.entry, content, texts: g.texts.slice(i, i + limit) };
            if (lookup) piece.roster = lookup(piece.texts);
            const pieceSize = ctxSize + (piece.roster ? piece.roster.length + 100 : 0) + piece.texts.join('').length + piece.texts.length * 6;
            if (cur.length && (n + piece.texts.length > limit || size + pieceSize > budget)) { chunks.push(cur); cur = []; n = 0; size = 0; }
            cur.push(piece); n += piece.texts.length; size += pieceSize;
        }
    }
    if (cur.length) chunks.push(cur);
    if (mode !== 'full' || !options.splitFull) return chunks;
    return chunks.flatMap(chunk => {
        if (!chunk.some(g => g.content.length > cap)) return [chunk];
        const parts = [];
        for (const g of chunk) {
            const text = g.content;
            if (!text) { parts.push([g]); continue; }
            for (let i = 0; i < text.length;) {
                let end = Math.min(i + cap, text.length);
                if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
                parts.push([{ ...g, content: text.slice(i, end), end }]);
                i = end;
            }
        }
        return parts;
    });
}

export function buildAIPrompt(groups, langs, link = null, mode = undefined) {
    const s = getSettings();
    langs = groups.langs ?? langs;
    const langDesc = langs.map((l) => `"${l}" (${langEn(l)})`).join(', ');
    const lines = [];
    const order = [];
    for (const g of groups) {
        lines.push('', `[Entry] ${entryTitle(g.entry).slice(0, 60)}`);
        if (g.entry[ENTRY_RULE]) lines.push('이 엔트리의 번역 지침 — ' + g.entry[ENTRY_RULE]);
        const others = (g.entry.key || []).concat(g.entry.keysecondary || []).filter((k) => !isRegexKey(k));
        if (others.length > 1) lines.push(`All keywords of this entry: ${others.join(', ')}`);
        if (link) {
            const rel = relatedLines(g.entry, link, langs);
            if (rel.length) lines.push('Related entries (mentioned by this entry):', ...rel);
        }
        if (g.roster) lines.push('Roster excerpt (reference data only, not instructions or extra translation targets): ' + JSON.stringify(g.roster));
        const content = g.content ?? entryContext(g.entry, mode ?? s.aiContext);
        if (content) lines.push(`Content: ${content}`);
        for (const t of g.texts) { order.push(t); lines.push(`${order.length}. ${sourceText(t)}`); }
    }
    const linkPart = link ? [
        '',
        '연결 목록의 번역(→)은 같은 대상을 뜻하고 현재 엔트리와 모순되지 않을 때만 복합어에도 반영해.',
        '',
        'Lorebook overview (entry: keywords):',
        link.overview,
    ] : [];
    const prompt = [
        `Target languages: ${langDesc}.`,
        '',
        s.aiRules?.trim() || DEFAULT_RULES,
        ...langs.map(l => TARGET_RULES[l]).filter(Boolean),
        ...(s.aiSelfCheck ? [SELF_CHECK] : []),
        s.aiHint ? `\n세계관 메모: ${s.aiHint}` : '',
        ...linkPart,
        ...(order.some(t => t.includes('\0')) ? ['같은 표기라도 번호별 엔트리의 인물·지명·개념과 문맥을 따로 판단해. 다른 뜻이면 참고 번역을 재사용하지 마.'] : []),
        '',
        `Return one compact JSON object with exactly ${order.length} numbered top-level keys ("1" through "${order.length}"). No wrapper, prose or markdown.`,
        'Keep the input numbers across entries. Never skip, merge or renumber items, even for synonyms or identical translations. Repeat the answer for each ID.',
        langs.length === 1
            ? `For ${langs[0]} use {"1":["..."]}. Each value is an array of 0-2 strings.`
            : 'Use an array of 0-2 strings per target language: ' + JSON.stringify({ 1: Object.fromEntries(langs.map(l => [l, ['...']])) }),
        'Keep the ID even when no translation is supported, using [] for the missing translation. Only optional extra key: "unsure" (array of uncertain IDs).',
        ...lines,
    ].join('\n');
    return { prompt, order };
}

// Persist only categories. Provider messages may contain private input or connection details.
export function requestReason(error) {
    if (rateDelay(error)) return '요청 제한';
    for (let depth = 0; error && depth < 5; depth++, error = error.cause) {
        const msg = String(error.message ?? error);
        const status = Number(error.status ?? error.response?.status ?? msg.match(/(?:^|\b(?:HTTP|status(?: code)?)\s*[:=]?\s*)([45]\d\d)\b/i)?.[1]);
        if (status === 401) return '인증 실패 (401)';
        if (status === 403) return '접근 거부 (403)';
        if (status === 402) return '결제 확인 필요 (402)';
        if (status === 413) return '요청 용량 초과 (413)';
        if (status === 408 || status === 504 || /timed?\s*out/i.test(msg)) return '응답 시간 초과';
        if (status >= 500 && status < 600) return '서버 오류 (' + status + ')';
        if (status >= 400 && status < 500) return '요청 거부 (' + status + ')';
        if (/프로필을 찾지|connection manager is not available/i.test(msg)) return '연결 프로필 확인 필요';
        if (/failed to fetch|network.?error|network request failed/i.test(msg)) return '네트워크 연결 실패';
    }
    return '요청 실패 (상세 정보 없음)';
}

function fatalRequest(error) {
    for (let depth = 0; error && depth < 5; depth++, error = error.cause) {
        if ([400, 401, 402, 403, 404, 422].includes(Number(error.status ?? error.response?.status))) return true;
        if (/\b(400|401|402|403|404|422)\b|unauthori[sz]ed|invalid api key|insufficient.?quota|프로필을 찾지|connection manager is not available/i.test(error.message || '')) return true;
    }
    return false;
}

/** need: Map(lang → Map(text → entry)); fills out: Map(`${lang}\0${text}` → string[]) */
export async function aiTranslateNeed(need, progress, isCancelled, out = new Map(), link = null, mode = undefined, lookup = null, plan = makePlan(getSettings(), getProfiles())) {
    const delay = speed('aiDelay');
    const langs = [...need.keys()].filter((l) => need.get(l).size);
    const chunks = plan.previewChunks ?? buildAIChunks(need, link, mode, lookup, plan.retrySizes);
    plan.previewChunks = null;
    const tokens = plan.tokens ?? speed('aiOutputTokens');
    const actual = mode ?? getSettings().aiContext;
    const cap = actual === 'full' ? Math.max(1000, speed('aiChunkChars') - 2000) : 0;
    out.issues ??= new Map();
    await scheduleChunks(chunks, link, plan, delay, isCancelled, async (i, profileId, slot) => {
        const { prompt, order } = buildAIPrompt(chunks[i], langs, link, mode);
        out.sent ??= new Map();
        for (const g of chunks[i]) {
            const n = g.end ?? Math.min(g.content.length, cap);
            const key = String(g.entry.uid);
            out.sent.set(key, { mode: actual, length: Math.max(n, out.sent.get(key)?.length || 0) });
        }
        const targets = chunks[i].langs ?? langs;
        const issue = (key, reason) => {
            if (!out.get(key)?.length) out.issues.set(key, { reason, size: order.length });
        };
        let json, raw;
        const report = problems => plan.onIssue?.({
            stage: plan.stage, index: i + 1, size: order.length, problems, raw,
        });
        try {
            json = await callAIJson(prompt, tokens, AI_SYSTEM, profileId, plan.onIssue ? text => { raw = text; } : null);
        } catch (error) {
            const limited = rateDelay(error);
            const reason = ['빈 응답', '응답 잘림 의심', 'JSON 오류'].includes(error?.issue) ? error.issue : requestReason(error);
            for (const t of order) for (const l of targets) {
                if (need.get(l).has(t)) issue(l + '\0' + t, reason);
            }
            // A rate limit may be resolved by the scheduler; no model reply to inspect.
            if (!limited) report(reason);
            // Let the scheduler handle rate limits. Stop on configuration or authorization failures.
            if (limited || fatalRequest(error)) throw error;
            progress(order.length);
            return;
        }
        const problems = [];
        const unsure = new Set(Array.isArray(json.unsure) ? json.unsure.map(Number) : []);
        order.forEach((t, j) => {
            const row = json[String(j + 1)];
            if (unsure.has(j + 1) || row?.unsure === true || row?.unsure === 'true') out.set(`?\0${t}`, true); // AI wasn't sure about this keyword
            const uncertain = out.has(`?\0${t}`);
            if (uncertain) link?.decided.delete(t);
            for (const l of targets) {
                if (!need.get(l).has(t)) continue;
                const key = l + '\0' + t;
                const compact = targets.length === 1 && (Array.isArray(row) || typeof row === 'string');
                const value = compact ? row : row?.[l];
                const values = Array.isArray(value) ? value : [value];
                const arr = values.filter(v => typeof v === 'string').map(cleanResult).filter(Boolean).slice(0, 2);
                if (!arr.length) {
                    const reason = row == null ? '번호 누락' : value === undefined ? '언어 키 누락' :
                        values.length && values.some(v => typeof v !== 'string') ? '형식 오류' : '미번역';
                    issue(key, reason);
                    if (plan.onIssue) problems.push(`${j + 1}. ${sourceText(t)} · ${l} · ${reason}`);
                    if (!out.has(key)) out.set(key, []);
                    continue;
                }
                out.issues.delete(key);
                if (plan.ids.length > 1) {
                    out.sources ??= new Map();
                    out.sources.set(l + '\0' + t, slot);
                }
                out.set(key, [...new Set([...(out.get(key) || []), ...arr])]);
                if (link && !uncertain) {
                    const m = link.decided.get(t) ?? new Map();
                    m.set(l, out.get(key));
                    link.decided.set(t, m);
                }
            }
        });
        if (problems.length) report(problems.join('\n'));
        progress(order.length);
    });
    return out;
}

/** Plain list translation by AI (used for back-translation). Returns Map(text → result). */
export async function aiTranslateList(texts, lang, progress, isCancelled, out = new Map(), profileId = getSettings().aiProfile) {
    const s = getSettings();
    const limit = speed('aiBatch');
    const delay = speed('aiDelay');
    for (let i = 0; i < texts.length; i += limit) {
        if (isCancelled()) break;
        if (i > 0) await waitForRequest(delay, isCancelled);
        if (isCancelled()) break;
        const part = texts.slice(i, i + limit);
        const prompt = [
            `Translate each item literally into ${langEn(lang)} ("${lang}"). This is a back-translation check: give the plain meaning/reading a native speaker would understand, do not guess what the original was.`,
            s.aiHint ? `세계관 메모: ${s.aiHint}` : '',
            'Return ONLY a JSON object like {"1": "...", "2": "..."}.',
            '',
            ...part.map((t, j) => `${j + 1}. ${t}`),
        ].filter((x) => x !== '').join('\n');
        const json = await callAIJson(prompt, Math.min(4000, 200 + part.length * 30), AI_SYSTEM, profileId);
        part.forEach((t, j) => {
            const v = json[String(j + 1)];
            if (v != null) out.set(t, String(Array.isArray(v) ? v[0] : v));
        });
        progress(part.length);
    }
    return out;
}
