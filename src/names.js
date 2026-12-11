// Other names of an entry: rules over its content (자·호…, no tokens) and Wikidata lookups.
import { HAN, RE_HAN, cleanResult, norm, scriptOf } from './core.js';

// ---------- other names (courtesy names 字, art names 號, childhood names …) ----------
const ALIAS_KO_MARKERS = '자|호|아명|소자|소명|별호|별명|도호|시호|법명|표자';
const ALIAS_HAN_MARKERS = '小字|表字|小名|幼名|字|號|号';
const ALIAS_KIND = { 자: '자(字)', 표자: '자(字)', 字: '자(字)', 表字: '자(字)', 호: '호(號)', 별호: '호(號)', 도호: '호(號)', 號: '호(號)', 号: '호(號)',
    아명: '아명', 소자: '아명', 소명: '아명', 小字: '아명', 小名: '아명', 幼名: '아명', 시호: '시호', 법명: '법명', 별명: '별명' };
/** English labels ("Courtesy name: Gongtai (公臺)"); the Chinese spelling in brackets is taken. */
const ALIAS_EN_KIND = { courtesy: '자(字)', style: '자(字)', art: '호(號)', pen: '호(號)', childhood: '아명', milk: '아명',
    posthumous: '시호', dharma: '법명', buddhist: '법명', nickname: '별명' };
/** Characters of ordinary sentences that don't appear in names (他把这个字写坏了, 號稱第一, “字更難看”). */
const RE_NOT_NAME = /[的了得很吗呢吧着过稱称更也都還还是不太真最又就才被把嗎過著]/;

/**
 * Other names of an entry written in its content, found by simple rules (no tokens):
 *  "자는 맹덕(孟德)", "호: 와룡", "字孟德", "小字阿瞞", and "맹덕(孟德)" after a name we already know.
 * Returns [{ t, kind }] for words that are not keywords yet.
 */
export function extractAliases(e, knownNames) {
    const text = String(e.content || '');
    if (!text) return [];
    const have = new Set([...(e.key || []), ...(e.keysecondary || [])].map(norm));
    const names = new Set([...knownNames].map(norm).filter(Boolean));
    const out = new Map();
    const put = (t, kind) => {
        t = cleanResult(t);
        if (!t || t.length > 8 || have.has(norm(t))) return;
        if (!out.has(norm(t))) out.set(norm(t), { t, kind });
    };
    // Korean markers: 자는 맹덕 / 자: 맹덕 / 자(字)는 맹덕(孟德) / **자**: 맹덕 / 자 — 孟德(맹덕) / 자는 공대이다
    const reKo = new RegExp(`(?:^|[\\s,.;·(\\[「『"'“‘*])(${ALIAS_KO_MARKERS})\\s*(?:\\(\\s*[字號号]\\s*\\)\\s*)?\\**\\s*(?:는|은|:|：|=|[—–-](?=\\s))\\s*\\**\\s*["'“‘「『]?` +
        `(?:([가-힣]{1,6}?)(?:이다|이며|이고|이었다|였다|이라고|라고|이라는|라는|이라|으로)?(?![가-힣])|([${HAN}]{1,6}))(?:\\s*\\(\\s*([${HAN}]{1,6}|[가-힣]{1,6})\\s*\\))?`, 'g');
    for (const m of text.matchAll(reKo)) {
        const kind = ALIAS_KIND[m[1]] || m[1];
        const t = m[2] || m[3];
        put(t, kind);
        if (m[4]) put(m[4], kind);
        names.add(norm(t));
    }
    // Chinese markers: 字孟德 / 小字阿瞞 / 號臥龍. 字 also means a written character or handwriting
    // (他的字更难看), so the marker must start a line, follow punctuation or a space, or follow a known name (諸葛亮字孔明).
    const afterName = (i) => [...names].some((n) => text.slice(Math.max(0, i - n.length), i).toLowerCase() === n);
    const reHan = new RegExp(`(${ALIAS_HAN_MARKERS})[\\s:：]*([${HAN}]{2,4})(?![${HAN}])|(${ALIAS_HAN_MARKERS})[\\s:：]*([${HAN}]{2})`, 'g');
    for (const m of text.matchAll(reHan)) {
        const t = m[2] || m[4];
        if ((RE_HAN.test(text[m.index - 1] || '') && !afterName(m.index)) || RE_NOT_NAME.test(t)) continue;
        const marker = m[1] || m[3];
        put(t, ALIAS_KIND[marker] || marker);
    }
    // English labels: "Courtesy name: Gongtai (公臺)", "Art name: Wolong (臥龍)"
    const reEn = new RegExp(`\\b(courtesy|style|art|pen|childhood|milk|posthumous|dharma|buddhist)[ -]names?\\b|\\b(nickname)s?\\b`, 'gi');
    for (const m of text.matchAll(reEn)) {
        if (/martial\s*$/i.test(text.slice(Math.max(0, m.index - 10), m.index))) continue; // "martial art names" is not 호
        // the Chinese spelling may be in brackets or not: "Gongtai (公臺)", "公臺 (Gongtai)", "公臺"
        const rest = text.slice(m.index + m[0].length).match(new RegExp(`^\\**\\s*(?:[:：=—–-]|is|was)?[^\\n.;。${HAN}]{0,40}?([${HAN}]{1,6})(?![${HAN}])`, 'i'));
        if (rest) put(rest[1], ALIAS_EN_KIND[(m[1] || m[2]).toLowerCase()]);
    }
    // 맹덕(孟德) or 孟德(맹덕): the other spelling next to a name we know (title, keywords, names found above)
    const reParen = new RegExp(`([가-힣]{1,8})\\s*\\(\\s*([${HAN}]{1,8})\\s*\\)|([${HAN}]{1,8})\\s*\\(\\s*([가-힣]{1,8})\\s*\\)`, 'g');
    for (const m of text.matchAll(reParen)) {
        const [ko, han] = m[1] ? [m[1], m[2]] : [m[4], m[3]];
        if (names.has(norm(ko))) put(han, '한자 표기');
        else if (names.has(norm(han))) put(ko, '한글 표기');
    }
    return [...out.values()];
}

// ---------- Wikidata (free public data; only the searched name is sent) ----------
const WD_API = 'https://www.wikidata.org/w/api.php';
const WD_LANGS = { ko: 'ko', en: 'en', ja: 'ja', zh: 'zh-CN', 'zh-hans': 'zh-CN', 'zh-cn': 'zh-CN', 'zh-sg': 'zh-CN', 'zh-hant': 'zh-TW', 'zh-tw': 'zh-TW', 'zh-hk': 'zh-TW' };

async function wdGet(params) {
    const url = `${WD_API}?${new URLSearchParams({ ...params, format: 'json', origin: '*' })}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`위키데이터 응답 ${res.status}`);
    return res.json();
}
/** Items whose name matches (up to 5), with label and description in Korean when there is one. */
export async function wdSearch(name) {
    const lang = ({ hangul: 'ko', han: 'zh', kana: 'ja' })[scriptOf(name)] || 'en';
    const r = await wdGet({ action: 'wbsearchentities', search: name, language: lang, uselang: 'ko', type: 'item', limit: '5' });
    return (r.search || []).map((x) => ({ id: x.id, label: x.label || x.id, desc: x.description || '' }));
}
/** Labels and aliases of items, mapped to this extension's language codes: { Q123: [{t, lang}] }. */
export async function wdNames(ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += 50) {
        const r = await wdGet({ action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'labels|aliases', languages: Object.keys(WD_LANGS).join('|') });
        for (const [id, ent] of Object.entries(r.entities || {})) {
            const seen = new Map();
            const add = (lang, t) => {
                const code = WD_LANGS[lang];
                t = String(t || '').trim();
                if (code && t && !seen.has(norm(t))) seen.set(norm(t), { t, lang: code });
            };
            for (const [lang, v] of Object.entries(ent.labels || {})) add(lang, v.value);
            for (const [lang, list] of Object.entries(ent.aliases || {})) for (const v of list) add(lang, v.value);
            out[id] = [...seen.values()];
        }
    }
    return out;
}
