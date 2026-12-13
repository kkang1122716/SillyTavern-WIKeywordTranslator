// Ways to open the translator from SillyTavern: the World Info editor button.
import { ctx, el, getSettings } from '../core.js';
// All entry points share one popup. Show feedback before downloading the editor.
let opening = false;
let windowModule;
function loadWindow() {
    // Reuse only the code. Book, profile, and popup state are fresh on each open.
    return windowModule ??= import('./window.js').catch(error => {
        windowModule = undefined;
        throw error;
    });
}
export async function openTranslator(presetBook) {
    if (opening) return;
    opening = true;
    const c = ctx();
    const host = el('div', { class: 'wikt-root' });
    const lifecycle = { closed: false };
    const close = () => {
        if (lifecycle.closed) return;
        lifecycle.closed = true;
        lifecycle.onClose?.();
    };
    async function mount() {
        host.replaceChildren(el('p', { role: 'status', text: '키워드 번역기를 여는 중…' }));
        try {
            const { mountTranslator } = await loadWindow();
            if (!lifecycle.closed) await mountTranslator(presetBook, host, lifecycle);
        } catch (error) {
            console.error('[WIKT] open', error);
            if (!lifecycle.closed) host.replaceChildren(el('p', { role: 'alert', text: '번역기를 열지 못했어요. 페이지를 새로고침한 후 다시 시도해 주세요.' }));
        }
    }
    try {
        void mount();
        await c.callGenericPopup(host, c.POPUP_TYPE.TEXT, '', {
            wide: true, large: true, allowVerticalScrolling: true, leftAlign: true, okButton: '닫기',
            onClosing: () => lifecycle.onClosing?.() ?? true,
            onClose: close,
        });
    } catch (error) {
        console.error('[WIKT] popup', error);
        toastr.error('번역기 창을 열지 못했어요.');
    } finally {
        close();
        opening = false;
    }
}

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
