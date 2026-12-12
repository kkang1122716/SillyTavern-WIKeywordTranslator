// Which part of an entry's text the AI reads in "본문 일부" mode: a character range, or chosen sub-headings.
// Plain character counts (a = 1, 간 = 1), no tokens and no requests.
import { clampInt, getSettings, norm } from './core.js';

/** Heading text made comparable across entries: "## **BASIC:**" and "## Basic" are the same heading. */
export const headingKey = (t) => norm(String(t).replace(/[*_`]/g, '').replace(/[:：]\s*$/, '').trim());

const RE_HEADING = /^\s{0,3}(#{1,6})\s*(.*?)\s*#*\s*$/;

/** Markdown headings of a text: [{ level, title, key, start, end }] (start/end: offsets of the heading line). */
export function headingsOf(text) {
    const out = [];
    let pos = 0;
    for (const line of String(text || '').split('\n')) {
        const m = line.match(RE_HEADING);
        if (m && m[2]) out.push({ level: m[1].length, title: m[2], key: headingKey(m[2]), start: pos, end: pos + line.length });
        pos += line.length + 1;
    }
    return out;
}

/** The snippet settings in one object, so results can remember what was sent. */
export function snippetConfig(s = getSettings()) {
    return {
        by: s.snippetBy === 'sections' ? 'sections' : 'chars',
        start: clampInt(s.contentStart, 0, 100000, 0),
        chars: clampInt(s.contentChars, 10, 5000, 300),
        titles: Array.isArray(s.snippetSections) ? s.snippetSections.filter((t) => headingKey(t)) : [],
        sections: Array.isArray(s.snippetSections) ? s.snippetSections.map(headingKey).filter(Boolean) : [],
    };
}

/**
 * Where the part to send sits in `text`: chars → `chars` characters from `start`;
 * sections → each chosen heading with its body (and the headings above it, so "# 예시갑" stays with "## BASIC").
 * An entry without any chosen heading gets the character range instead.
 * Returns { ranges: [[from, to]], fallback }.
 */
export function snippetRanges(text, cfg = snippetConfig()) {
    text = String(text || '');
    // an entry shorter than the start offset gets its beginning instead of nothing
    const byChars = () => { const st = cfg.start < text.length ? cfg.start : 0; return [[st, Math.min(text.length, st + cfg.chars)]]; };
    if (cfg.by !== 'sections' || !cfg.sections.length) return { ranges: byChars(), fallback: false };
    const want = new Set(cfg.sections);
    const hs = headingsOf(text);
    const ranges = [];
    let lastEnd = -1;
    hs.forEach((h, i) => {
        if (!want.has(h.key) || h.start < lastEnd) return;
        let end = text.length;
        for (let j = i + 1; j < hs.length; j++) if (hs[j].level <= h.level) { end = hs[j].start; break; }
        const parents = [];
        let lvl = h.level;
        for (let j = i - 1; j >= 0 && lvl > 1; j--) {
            if (hs[j].level < lvl) { lvl = hs[j].level; if (hs[j].start >= lastEnd) parents.unshift([hs[j].start, hs[j].end]); }
        }
        while (end > h.start && /\s/.test(text[end - 1])) end--;
        ranges.push(...parents, [h.start, end]);
        lastEnd = end;
    });
    if (!ranges.length) return { ranges: byChars(), fallback: true };
    return { ranges, fallback: false };
}
/** The text to send (see snippetRanges). */
export function snippetOf(text, cfg = snippetConfig()) {
    text = String(text || '');
    return snippetRanges(text, cfg).ranges.map(([a, b]) => text.slice(a, b)).join('\n');
}

/** Short label of a snippet setting: "앞 300자", "120자부터 300자", "소제목 BASIC·PERSONA". */
export function snippetLabel(cfg = snippetConfig()) {
    if (cfg.by === 'sections' && cfg.sections.length) {
        const t = cfg.titles?.length ? cfg.titles : cfg.sections;
        const names = t.slice(0, 3).join('·') + (t.length > 3 ? ` 외 ${t.length - 3}개` : '');
        return `소제목 ${names}`;
    }
    return cfg.start ? `${cfg.start}자부터 ${cfg.chars}자` : `앞 ${cfg.chars}자`;
}
