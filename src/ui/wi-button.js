// Ways to open the translator from SillyTavern: the World Info editor button.
import { el, getSettings } from '../core.js';
import { openTranslator } from './window.js';

/** The book open in the World Info editor, if any. */
export function currentEditorBook() {
    const t = $('#world_editor_select').find(':selected');
    return t.val() !== '' ? t.text() : undefined;
}

function addWIButton() {
    if (document.getElementById('wikt_wi_button')) return;
    const anchor = document.getElementById('world_backfill_memos') || document.getElementById('world_popup_new');
    if (!anchor) return;
    const btn = el('div', {
        id: 'wikt_wi_button',
        class: 'menu_button fa-solid fa-language',
        title: '키워드 번역 (WI Keyword Translator)',
        onclick: () => openTranslator(currentEditorBook()),
    });
    anchor.after(btn);
}
/** Shows or hides the World Info editor button to match the setting. */
export function syncWIButton() {
    const s = getSettings();
    if (s.wiButton) addWIButton();
    const b = document.getElementById('wikt_wi_button');
    if (b) b.style.display = s.wiButton ? '' : 'none';
}
