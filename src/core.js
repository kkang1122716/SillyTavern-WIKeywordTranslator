// Shared helpers: SillyTavern context, settings, DOM builder, keyword and chat text helpers.
import { MODULE, OLD_DEFAULT_RULES, PROVIDER_CARDS, SPEED_DEFAULTS, SPEED_LIMITS, defaultSettings } from './constants.js';

export const ctx = () => SillyTavern.getContext();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function waitForRequest(ms, cancelled) {
    const signal = cancelled.signal;
    if (!signal) return sleep(ms);
    if (signal.aborted) return Promise.resolve();
    return new Promise(resolve => {
        const timer = setTimeout(finish, ms);
        function finish() {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
    });
}
export function clampInt(v, min, max, def) {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(max, Math.max(min, Math.round(n)));
}

export function getSettings() {
    const { extensionSettings } = ctx();
    if (!extensionSettings[MODULE]) extensionSettings[MODULE] = structuredClone(defaultSettings);
    const s = extensionSettings[MODULE];
    // 1.0.7 migration: "content chars > 0" used to mean "send a snippet"
    if (!Object.hasOwn(s, 'aiContext')) {
        s.aiContext = Number(s.contentChars) > 0 ? 'snippet' : 'keywords';
        if (!(Number(s.contentChars) > 0)) s.contentChars = defaultSettings.contentChars;
    }
    if (s.aiRules && s.aiRules.trim() === OLD_DEFAULT_RULES) s.aiRules = '';
    for (const k of Object.keys(defaultSettings)) {
        if (!Object.hasOwn(s, k)) s[k] = structuredClone(defaultSettings[k]);
    }
    if (!Object.hasOwn(PROVIDER_CARDS, s.provider)) s.provider = defaultSettings.provider;
    if (s.historyVersion !== 2) {
        s.originals ??= {};
        s.undoLog ??= [];
        s.addedReg ??= {};
    }
    return s;
}
export const save = () => ctx().saveSettingsDebounced();
/** A speed setting (batch size, delay, chunk size), kept within its allowed range. */
export function speed(key) {
    const s = getSettings();
    const value = clampInt(s[key], ...SPEED_LIMITS[key], SPEED_DEFAULTS[key]);
    return key === 'aiBatch' && !s.largeBatch ? Math.min(100, value) : value;
}

// ---------- small DOM helper (textContent only, no innerHTML from data) ----------
export function el(tag, attrs = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else if (k === 'value') n.value = v;
        else if (k === 'checked') n.checked = !!v;
        else if (v === true) n.setAttribute(k, '');
        else n.setAttribute(k, String(v));
    }
    for (const c of children.flat()) {
        if (c == null || c === false) continue;
        n.append(c instanceof Node ? c : String(c));
    }
    return n;
}

// ---------- keyword helpers ----------
export const RE_HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
export const RE_KANA = /[぀-ヿ]/;
export const HAN = '\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF';
export const RE_HAN = new RegExp(`[${HAN}]`);
export const RE_LATIN = /[A-Za-z]/;
export const RE_LETTER = /\p{L}/u;

export const norm = (s) => String(s ?? '').trim().toLowerCase();
export const normLoose = (s) => norm(s).replace(/[\s\-_'’·.]/g, '');
export const isRegexKey = (k) => /^\/[\s\S]+\/[dgimsuvy]*$/.test(String(k).trim());

/** True when the keyword is already written in the target language, so translating it is pointless. */
export function alreadyInLang(kw, lang) {
    switch (lang) {
        case 'ko': return RE_HANGUL.test(kw);
        case 'ja': return RE_KANA.test(kw);
        case 'en': return RE_LATIN.test(kw) && !RE_HANGUL.test(kw) && !RE_HAN.test(kw) && !RE_KANA.test(kw);
        default: return false; // zh: still run, so 華山派 → 华山派 (simplified/traditional) gets added
    }
}

/** Language of a source keyword, used as the back-translation target. */
export function detectLang(kw) {
    if (RE_HANGUL.test(kw)) return 'ko';
    if (RE_KANA.test(kw)) return 'ja';
    if (RE_HAN.test(kw)) return 'zh-CN';
    return 'en';
}

/** Writing system of a keyword: keywords are only compared with mentions in the same script. */
export function scriptOf(kw) {
    if (RE_HANGUL.test(kw)) return 'hangul';
    if (RE_KANA.test(kw)) return 'kana';
    if (RE_HAN.test(kw)) return 'han';
    if (RE_LATIN.test(kw)) return 'latin';
    return 'other';
}

/** Does a keyword look like it is in one of these languages (script based; zh-CN/zh-TW can't be told apart)? */
export function looksLike(kw, langs) {
    const sc = scriptOf(kw);
    return langs.some((l) => (l === 'ko' && sc === 'hangul') || (l === 'ja' && sc === 'kana') ||
        ((l === 'zh-CN' || l === 'zh-TW') && sc === 'han') || (l === 'en' && sc === 'latin'));
}

export function cleanResult(s) {
    return String(s ?? '')
        .replace(/^[\s"'“”‘’「」『』《》【】]+|[\s"'“”‘’「」『』《》【】。．.,，、!！?？]+$/g, '')
        .trim();
}

export const splitInput = (s) => String(s ?? '').split(/[,，]/).map((x) => x.trim()).filter(Boolean);
export const entryTitle = (e) => (e.comment || (e.key || [])[0] || `#${e.uid}`).toString();
/** Entry content with runs of spaces and blank lines squeezed. */
export const entryText = (e) => String(e?.content || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
/** Does the entry have any primary or secondary keyword? */
export const hasKeywords = (e) => ['key', 'keysecondary'].some((x) => (e[x] || []).some((k) => String(k).trim()));
export const keyFields = (withSecondary) => (withSecondary ? ['key', 'keysecondary'] : ['key']);
/** Entry title as a keyword, for entries that have no keywords ("# 예시", "[예시]" → "예시"). */
export const titleKeyword = (e) => String(e.comment || '').replace(/^[\s#*\-]+/, '').replace(/^[\[(【「](.*)[\])】」]$/, '$1').trim();

export function countHits(hayLower, needle) {
    const n = norm(needle);
    if (!n || !hayLower) return 0;
    let c = 0, i = 0;
    while ((i = hayLower.indexOf(n, i)) !== -1) { c++; i += n.length; }
    return c;
}
/** Matches of a /regex/ keyword (1 or 0), safely. */
export function regexHit(k, text) {
    try {
        const m = String(k).trim().match(/^\/([\s\S]+)\/([dgimsuvy]*)$/);
        const flags = m[2].replace('g', '');
        return new RegExp(m[1], flags.includes('i') ? flags : `${flags}i`).test(text) ? 1 : 0;
    } catch { return 0; }
}

/** Text split into nodes with the given words wrapped in <mark> (text nodes only, no HTML). */
export function markTerms(text, terms) {
    const list = [...terms].filter(Boolean).sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!list.length) return [text];
    const re = new RegExp(list.join('|'), 'gi');
    const out = [];
    let last = 0;
    for (const m of text.matchAll(re)) {
        if (!m[0]) continue;
        if (m.index > last) out.push(text.slice(last, m.index));
        out.push(el('mark', { text: m[0] }));
        last = m.index + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
}

// ---------- chat text ----------
/** All visible (not hidden) chat messages, for the "채팅 N회" counts in the translate preview. */
export function chatMessages() {
    return (ctx().chat || []).filter((m) => !m.is_system && m.mes).map((m) => String(m.mes));
}
/** Hidden messages (/hide) are stored with is_system = true; ST's own UI notices carry another extra.type. */
const isHiddenMsg = (m) => !!m.is_system && !(m.extra?.type && m.extra.type !== 'narrator');

/** Messages for the diagnose tab, following its range + hidden settings. */
export function rangeMessages() {
    const s = getSettings();
    const chat = ctx().chat || [];
    let list = chat.map((m, id) => ({ id, m })).filter(({ m }) => m.mes && (!m.is_system || (s.diagHidden && isHiddenMsg(m))));
    if (s.diagRange === 'recent') list = list.slice(-clampInt(s.diagMsgs, 1, 100000, 100));
    else if (s.diagRange === 'range') {
        const a = clampInt(s.diagFrom, 0, 1e7, 0), b = clampInt(s.diagTo, 0, 1e7, chat.length - 1);
        list = list.filter((x) => x.id >= Math.min(a, b) && x.id <= Math.max(a, b));
    }
    return list.map(({ id, m }) => ({ id, name: String(m.name || ''), text: String(m.mes) }));
}
