// Translation: free translators (Google/Bing via ST server), AI requests and prompts,
// links between entries, and the checks shown on results.
import { AI_SYSTEM, DEFAULT_RULES, SELF_CHECK, TARGET_RULES, langEn } from './constants.js';
import { makePlan, scheduleChunks } from './parallel.js';
import { snippetOf } from './snippet.js';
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
    const call = async (text) => {
        if (!first) await waitForRequest(delay, isCancelled);
        if (isCancelled()) throw new Error('중지');
        first = false;
        try {
            return await freeTranslateOne(provider, text, lang);
        } catch (e) {
            console.warn('[WIKT] request failed, retrying once', e);
            await waitForRequest(Math.max(3000, delay * 4), isCancelled);
            if (isCancelled()) throw e;
            return await freeTranslateOne(provider, text, lang);
        }
    };

    for (const chunk of chunks) {
        if (isCancelled()) break;
        if (chunk.length === 1) {
            out.set(chunk[0], [await call(chunk[0])]);
        } else {
            const lines = (await call(chunk.join('\n'))).split(/\r?\n/).filter((l) => l.trim() !== '');
            if (lines.length === chunk.length) {
                chunk.forEach((t, i) => out.set(t, [lines[i]]));
            } else {
                for (const t of chunk) {
                    if (isCancelled()) break;
                    out.set(t, [await call(t)]);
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

export async function callAIJson(prompt, maxTokens, system, profileId) {
    const raw = await callAI(prompt, maxTokens, system, profileId);
    try { return parseJsonLoose(raw); }
    catch { throw new Error('AI 응답 형식을 확인할 수 없어요.'); }
}

/** Entry content sent with AI translation, per the "보낼 정보" choice ('' for keywords only). `mode` overrides the setting. */
function entryContext(e, mode = getSettings().aiContext) {
    if (mode === 'keywords') return '';
    const text = entryText(e);
    if (!text) return '';
    if (mode === 'snippet') return snippetOf(text);
    if (getSettings().splitFull) return text;
    // full: cap so a single giant entry still fits into one request
    const cap = Math.max(1000, speed('aiChunkChars') - 2000);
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

export const backOk = (a) => a.back != null && normLoose(a.back) === normLoose(a.src);
export const cmpOk = (a) => a.alt != null && a.alt.some((x) => norm(x) === norm(a.t));
// Cross-check beats back-translation: if both methods agree, a mismatching back-translation
// (e.g. romanized names like Cheongmyeong → 清明 → Qingming) is not a warning.
export function isSuspicious(a) {
    if (a.alias) return false; // written as-is in the entry content
    if (a.mismatch && a.orig == null) return true; // compound/short keyword translations disagree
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

export function buildAIChunks(need, link = null, mode = undefined, lookup = null) {
    const limit = speed('aiBatch');
    const maxChars = speed('aiChunkChars');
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
        const ctxSize = entryContext(g.entry, mode).length + (g.entry[ENTRY_RULE]?.length || 0) + 200 + (link ? 120 * Math.min(8, link.links.get(String(g.entry.uid))?.size || 0) : 0);
        // keep an entry's keywords together, but never let one huge entry blow past the limit
        for (let i = 0; i < g.texts.length; i += limit) {
            const piece = { entry: g.entry, texts: g.texts.slice(i, i + limit) };
            if (lookup) piece.roster = lookup(piece.texts);
            const pieceSize = ctxSize + (piece.roster ? piece.roster.length + 100 : 0) + piece.texts.join('').length + piece.texts.length * 6;
            if (cur.length && (n + piece.texts.length > limit || size + pieceSize > budget)) { chunks.push(cur); cur = []; n = 0; size = 0; }
            cur.push(piece); n += piece.texts.length; size += pieceSize;
        }
    }
    if (cur.length) chunks.push(cur);
    if ((mode ?? getSettings().aiContext) !== 'full' || !getSettings().splitFull) return chunks;
    const cap = Math.max(1000, maxChars - 2000);
    return chunks.flatMap(chunk => {
        if (!chunk.some(g => entryText(g.entry).length > cap)) return [chunk];
        const parts = [];
        for (const g of chunk) {
            const text = entryText(g.entry);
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
        const content = g.content ?? entryContext(g.entry, mode);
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
        'Return ONLY a JSON object, no commentary. Keys are the numbers of the keywords below; each value maps target language codes to arrays of strings, plus optional "unsure": true, like {"1": {"zh-CN": ["..."]}, "2": {"zh-CN": ["...", "..."], "unsure": true}}.',
        ...lines,
    ].join('\n');
    return { prompt, order };
}

/** need: Map(lang → Map(text → entry)); fills out: Map(`${lang}\0${text}` → string[]) */
export async function aiTranslateNeed(need, progress, isCancelled, out = new Map(), link = null, mode = undefined, lookup = null, plan = makePlan(getSettings(), getProfiles())) {
    const delay = speed('aiDelay');
    const langs = [...need.keys()].filter((l) => need.get(l).size);
    const chunks = buildAIChunks(need, link, mode, lookup);
    await scheduleChunks(chunks, link, plan, delay, isCancelled, async (i, profileId, slot) => {
        const { prompt, order } = buildAIPrompt(chunks[i], langs, link, mode);
        out.sent ??= new Map();
        for (const g of chunks[i]) {
            const actual = mode ?? getSettings().aiContext;
            const n = g.end ?? (actual === 'full' ? Math.min(entryText(g.entry).length, Math.max(1000, speed('aiChunkChars') - 2000)) : 0);
            const key = String(g.entry.uid);
            out.sent.set(key, { mode: actual, length: Math.max(n, out.sent.get(key)?.length || 0) });
        }
        const json = await callAIJson(prompt, Math.min(8000, 400 + order.length * langs.length * 40), AI_SYSTEM, profileId);
        order.forEach((t, j) => {
            const row = json[String(j + 1)];
            if (!row || typeof row !== 'object') return;
            if (row.unsure === true || row.unsure === 'true') out.set(`?\0${t}`, true); // AI wasn't sure about this keyword
            const uncertain = out.has(`?\0${t}`);
            if (uncertain) link?.decided.delete(t);
            for (const l of langs) {
                if (!need.get(l).has(t)) continue;
                if (plan.ids.length > 1) {
                    out.sources ??= new Map();
                    out.sources.set(l + '\0' + t, slot);
                }
                const v = row[l];
                const arr = (Array.isArray(v) ? v : (v ? [v] : [])).map(String);
                const key = l + '\0' + t;
                out.set(key, [...new Set([...(out.get(key) || []), ...arr.map(cleanResult).filter(Boolean)])]);
                if (link && arr.length && !uncertain) {
                    const m = link.decided.get(t) ?? new Map();
                    m.set(l, arr.map(cleanResult).filter(Boolean));
                    link.decided.set(t, m);
                }
            }
        });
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
