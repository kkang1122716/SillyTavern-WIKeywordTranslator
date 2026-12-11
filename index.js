// WI Keyword Translator — adds translated trigger keywords (green-light keys) to World Info entries.
// Free mode uses SillyTavern's built-in translate endpoints (Google/Bing, 0 LLM tokens).
// AI mode sends keywords + entry titles (+ optional content snippet, off by default) to the chosen connection.
// Diagnose tab: free hit-count check, and an AI check (button only) that reads a chosen chat range.
// Undo history and the "added by this extension" registry live in extension settings (server-side),
// so they survive reloads, other browsers and other devices.
//
// Code layout (SillyTavern loads this file as an ES module):
//   src/constants.js  settings defaults, languages, prompts
//   src/core.js       settings access, DOM helper, keyword and chat helpers
//   src/translate.js  Google/Bing and AI translation
//   src/names.js      other names (courtesy names etc.) from entry text and Wikidata
//   src/diagnose.js   AI diagnosis prompt
//   src/store.js      undo history, "added by this extension" registry, saved results, background jobs
//   src/ui/*          the translator window and its tabs

import { ctx, el, getSettings } from './src/core.js';
import { migrateFromBrowser } from './src/store.js';
import { currentEditorBook, syncWIButton } from './src/ui/wi-button.js';
import { openTranslator } from './src/ui/window.js';

function addSettingsPanel() {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host || document.getElementById('wikt_settings')) return;
    const panel = el('div', { id: 'wikt_settings', class: 'inline-drawer' },
        el('div', { class: 'inline-drawer-toggle inline-drawer-header' },
            el('b', { text: '월드인포 키워드 번역' }),
            el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' })),
        el('div', { class: 'inline-drawer-content' },
            el('div', { class: 'menu_button menu_button_icon', onclick: () => openTranslator(currentEditorBook()) },
                el('i', { class: 'fa-solid fa-language' }), el('span', { text: '키워드 번역기 열기' })),
            el('small', { text: '세부 설정(AI 연결, 프롬프트, 속도·묶음)은 번역기 안의 "설정" 탭에 있어요.' })));
    host.append(panel);

    const menu = document.getElementById('extensionsMenu');
    if (menu && !document.getElementById('wikt_menu_item')) {
        menu.append(el('div', { id: 'wikt_menu_item', class: 'list-group-item flex-container flexGap5', onclick: () => openTranslator(currentEditorBook()) },
            el('div', { class: 'fa-solid fa-language extensionsMenuExtensionButton' }),
            '월드인포 키워드 번역'));
    }
}

function registerSlash() {
    try {
        const { SlashCommandParser, SlashCommand } = ctx();
        if (!SlashCommandParser || !SlashCommand) return;
        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'wi-translate',
            callback: async (_args, value) => { openTranslator(String(value || '').trim() || currentEditorBook()); return ''; },
            helpString: '월드인포 키워드 번역기를 열어요. 예: /wi-translate 로어북이름',
        }));
    } catch (e) { console.warn('[WIKT] slash command not registered', e); }
}

(function init() {
    const { eventSource, event_types } = ctx();
    let started = false;
    const start = () => {
        if (started) return;
        started = true;
        getSettings(); addSettingsPanel(); syncWIButton(); registerSlash();
        migrateFromBrowser();
    };
    if (document.getElementById('extensions_settings')) start();
    else eventSource.once(event_types.APP_READY, start);
})();
