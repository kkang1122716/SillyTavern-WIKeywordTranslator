// Small UI pieces shared by the tabs: numbered steps, folds, and controls tied to a setting.
import { LANGS, defaultSettings } from '../constants.js';
import { clampInt, el, getSettings, save } from '../core.js';

export const step = (n, title, ...children) => el('section', { class: 'wikt-step' },
    el('div', { class: 'wikt-rail', 'aria-hidden': 'true' }, el('span', { class: 'wikt-stepnum', text: String(n) })),
    el('div', { class: 'wikt-stepbody' }, el('h4', { class: 'wikt-steptitle', text: title }), ...children));

export const fold = (title, sum, ...children) => el('details', { class: 'wikt-fold' },
    el('summary', {}, el('span', { class: 'wikt-foldtitle', text: title }), sum),
    el('div', { class: 'wikt-foldbody' }, ...children));

/** Checkbox for a true/false setting. */
export function checkSetting(key, after) {
    const s = getSettings();
    const cb = el('input', { type: 'checkbox', checked: s[key] });
    cb.addEventListener('change', () => { s[key] = cb.checked; save(); after?.(); });
    return cb;
}

/** Dropdown for a setting. options: [[value, text]] */
export function selectSetting(key, options, after) {
    const s = getSettings();
    const sel = el('select', { class: 'text_pole wikt-inline-select' }, options.map(([value, text]) => el('option', { value, text })));
    sel.value = s[key];
    sel.addEventListener('change', () => { s[key] = sel.value; save(); after?.(); });
    return sel;
}

/** Radio labels for a segmented choice. entries: [[value, text, title]] */
export function radios(name, current, entries, onPick) {
    return entries.map(([value, text, title]) => {
        const r = el('input', { type: 'radio', name, value, checked: current === value });
        r.addEventListener('change', () => { if (r.checked) onPick(value); });
        return el('label', { title }, r, el('span', { text }));
    });
}

/** One checkbox per language for a list setting; values in `keep` (like 'chat') stay in the list. */
export function langChecks(key, after, keep = []) {
    const s = getSettings();
    const boxes = LANGS.map((l) => {
        const cb = el('input', { type: 'checkbox', value: l.code, checked: s[key].includes(l.code) });
        cb.addEventListener('change', () => {
            s[key] = boxes.filter((x) => x.checked).map((x) => x.value).concat(s[key].filter((x) => keep.includes(x)));
            save();
            after?.();
        });
        return cb;
    });
    return boxes;
}

/** Number box for a setting, kept within min..max. */
export function numField(label, key, min, max, step, help) {
    const s = getSettings();
    const inp = el('input', { class: 'text_pole wikt-num', type: 'number', min, max, step, value: s[key] });
    inp.addEventListener('input', () => { s[key] = clampInt(inp.value, min, max, defaultSettings[key]); save(); });
    inp.addEventListener('change', () => { inp.value = s[key]; });
    const row = el('div', { class: 'wikt-setrow' }, el('span', { class: 'wikt-setlabel', text: label }), inp,
        help ? el('small', { class: 'wikt-note', text: help }) : null);
    row.input = inp;
    return row;
}
