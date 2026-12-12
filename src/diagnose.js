// AI diagnosis: prompt and chat splitting.
import { entryTitle, getSettings, isRegexKey } from './core.js';

export function buildDiagPrompt(entries, text) {
    const s = getSettings();
    const list = entries.map((e, i) => `E${i + 1}. ${entryTitle(e).slice(0, 60)} — keywords: ${(e.key || []).filter((k) => !isRegexKey(k)).join(', ')}`).join('\n');
    return [
        'Below is part of a roleplay (numbered messages) and a list of lorebook entries.',
        'For each entry that is mentioned in this text, list EVERY exact string in the text that refers to it: names, nicknames, titles, alternate spellings, or the same name in another language. Include strings that are already keywords.',
        '- Copy each string exactly as written in the text (same characters/script). Do not translate or invent.',
        '- Only clear references to that specific entry; skip generic words and pronouns.',
        '- Omit entries that are not mentioned.',
        s.aiHint ? `세계관 메모: ${s.aiHint}` : '',
        'Return ONLY a JSON object like {"E1": ["..."], "E4": ["..."]}.',
        '',
        'Entries:',
        list,
        '',
        'Text:',
        '"""',
        text,
        '"""',
    ].filter((x) => x !== '').join('\n');
}

/** Splits messages into text blocks of at most maxChars (a single long message is split). */
export function chunkMessages(msgs, maxChars) {
    const out = [];
    let cur = '';
    for (const m of msgs) {
        const head = ('#' + m.id + ' ' + m.name + ': ').slice(0, Math.floor(maxChars / 2));
        let rest = m.text.replace(/\s+\n/g, '\n');
        while (head.length + rest.length > maxChars) {
            if (cur) { out.push(cur); cur = ''; }
            let end = maxChars - head.length;
            if (end > 1 && /[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
            out.push(head + rest.slice(0, end));
            rest = rest.slice(end);
        }
        const line = head + rest;
        if (cur && cur.length + line.length + 2 > maxChars) { out.push(cur); cur = ''; }
        cur += (cur ? '\n\n' : '') + line;
    }
    if (cur) out.push(cur);
    return out;
}
