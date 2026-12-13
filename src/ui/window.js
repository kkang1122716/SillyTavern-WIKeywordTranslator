// The translator window: shared state and helpers, tabs, theme, background jobs, closing.
// Each tab is built in its own file and talks to the others through the `ui` object.
import { UI_THEMES } from '../constants.js';
import { ctx, el, getSettings, norm, save, waitForRequest, speed, splitInput } from '../core.js';
import { applyOps, flushCache, loadProtectedBook, currentJob, jobRunning, loadCache, startJob, undoLast, writeCache, writeCacheSoon } from '../store.js';
import { getProfiles } from '../translate.js';
import { radios } from './controls.js';
import { buildDiagTab } from './diagnose-tab.js';
import { buildResults } from './results.js';
import { buildSettingsTab } from './settings-tab.js';
import { buildTranslateTab } from './translate-tab.js';
import { buildWikidata } from './wikidata.js';

export async function mountTranslator(presetBook, root, lifecycle) {
    const c = ctx();
    const s = getSettings();
    // Older SillyTavern versions expose only the module's live world_names array.
    const books = c.getWorldInfoNames?.() ?? (await import('/scripts/world-info.js')).world_names ?? [];
    if (lifecycle.closed) return;
    if (!books.length) { root.textContent = '월드인포(로어북)가 하나도 없어요.'; return; }

    const state = { book: books.includes(presetBook) ? presetBook : books[0], data: null, scope: 'all', picked: new Set(), rows: [], busy: false, job: null, cache: {} };
    /** Shared by all tabs. Each build* call below adds its elements and functions to it. */
    const ui = { c, s, state, books, busyButtons: [], stopButtons: [] };
    ui.isCancelled = () => !!state.job?.cancel;

    ui.confirmSend = async (message, count, preview) => {
        const page = el('input', { type: 'number', min: 1, max: count, value: 1, style: 'width:6em' });
        const body = el('pre', { style: 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:45vh;overflow:auto' });
        const show = () => { body.textContent = preview(Math.max(0, Math.min(count - 1, Math.floor(Number(page.value) || 1) - 1))); };
        page.addEventListener('input', show);
        const details = el('details', {}, el('summary', { text: '전송 예정 내용 보기' }), '요청 ', page, ' / ' + count, body);
        details.addEventListener('toggle', () => { if (details.open) show(); });
        const box = el('div', {}, el('p', { style: 'white-space:pre-wrap', text: message }),
            el('small', { text: '확장이 만드는 요청 기준입니다. 연결 프리셋과 이전 응답에 따른 참고 번역, 재시도·역번역 내용은 달라질 수 있어요.' }), count ? details : null);
        return (await c.callGenericPopup(box, c.POPUP_TYPE.CONFIRM, '', { wide: true, leftAlign: true, okButton: '전송', cancelButton: '취소' })) === c.POPUP_RESULT.AFFIRMATIVE;
    };

    // --- entries ---
    ui.entriesOf = (data) => Object.values(data?.entries || {}).sort((a, b) => (a.displayIndex ?? a.uid) - (b.displayIndex ?? b.uid));
    const inScope = (e) => !e.constant && (state.scope === 'all' || state.picked.has(String(e.uid)));
    /** Diagnose targets: entries with primary keywords. */
    ui.targetEntries = () => ui.entriesOf(state.data).filter((e) => inScope(e) && (e.key || []).length);
    /** Translate targets: entries with only secondary keywords or no keywords at all are included too. */
    ui.translationPool = () => ui.entriesOf(state.data).filter(e => !e.constant || (s.includeConstant && String(e.uid) !== state.rosterId));
    ui.translateTargets = () => ui.translationPool().filter(e => state.scope === 'all' || state.picked.has(String(e.uid)));
    ui.profileName = () => {
        if (!s.aiProfile) return '현재 연결';
        const p = getProfiles().find((x) => x.id === s.aiProfile);
        return p ? `프로필 "${p.name}"` : '선택한 프로필 없음 (다시 선택 필요)';
    };

    // --- busy state, progress, errors ---
    ui.setBusy = (b) => {
        state.busy = b;
        for (const x of ui.busyButtons) x.classList.toggle('disabled', b);
        ui.bookSel.disabled = b;
        const isJob = b && state.job && !state.job.done;
        for (const x of ui.stopButtons) x.style.display = isJob ? '' : 'none';
    };
    /** Blocks a new action while something runs; explains when another book's job is running. */
    ui.blocked = () => {
        if (jobRunning() && currentJob.book !== state.book) {
            toastr.warning(`다른 로어북("${currentJob.book}")에서 작업이 진행 중이에요. 끝난 뒤에 해 주세요.`);
            return true;
        }
        return state.loading || !state.data || state.busy || jobRunning();
    };
    ui.onStop = () => {
        if (state.job) { state.job.cancel = true; state.job.controller.abort(); }
        ui.status.textContent = '중지하는 중… (지금 보내는 요청이 끝나면 멈춰요)';
        if (ui.diagStatus) ui.diagStatus.textContent = ui.status.textContent;
    };
    ui.phase = (label, total, target = ui.status) => {
        let done = 0;
        const set = (t) => { target.textContent = t; if (state.job) state.job.text = t; };
        set(`${label}… 0 / ${total}`);
        return (n) => { done += n; set(`${label}… ${Math.min(done, total)} / ${total}`); };
    };
    ui.reportError = (e, title) => {
        console.error('[WIKT]', e);
        toastr.error(String(e?.message || e) + (e?.cause ? ` (${e.cause.message || e.cause})` : ''), title);
    };
    /** Pause between phases too, so a new phase's first request doesn't follow the last one instantly. */
    ui.gap = (kind) => waitForRequest(speed(kind === 'ai' ? 'aiDelay' : 'freeDelay'), ui.isCancelled);

    // --- saving keyword changes ---
    /** Applies ops to the book with the buttons disabled; done(res) updates the window afterwards. */
    ui.applyChanges = async (ops, emptyMsg, errorTitle, done) => {
        if (!ops.length) { toastr.info(emptyMsg); return; }
        ui.setBusy(true);
        try {
            const res = await applyOps(state.book, ops);
            state.data = res.data;
            await done(res);
        } catch (e) {
            ui.reportError(e, errorTitle);
        } finally {
            ui.setBusy(false);
        }
    };
    /** Toast for an apply that only adds; false when nothing was new. */
    ui.toastAdded = (res) => {
        if (!res.added) { toastr.info('새로 추가할 키워드가 없어요. (이미 다 있어요)'); return false; }
        toastr.success(`엔트리 ${res.entries}개에 키워드 ${res.added}개를 추가했어요.`, state.book);
        return true;
    };
    ui.onUndo = async () => {
        if (ui.blocked()) return;
        ui.setBusy(true);
        let r;
        try { r = await undoLast(); }
        catch (e) { ui.reportError(e, '되돌리기 실패'); }
        finally { ui.setBusy(false); }
        if (r && r.book === state.book) { state.data = r.data; ui.renderPickList(); ui.clearDiag(); ui.refreshDiagBadge(); }
    };

    // --- last results cache (per book, server file) ---
    const plainRow = r => ({ uid: r.uid, title: r.title, adds: r.adds, checked: r.checked !== false, value: r.value || null, seen: r.seen || null });
    ui.plainRows = () => state.rows.map(plainRow);
    ui.plainDiag = (d) => ({ rows: (d?.rows || []).map((r) => ({ ...r, items: r.items.map(({ cb, ...it }) => it) })) });
    ui.origin = (forceSeparate = false) => {
        const live = ctx();
        return '채팅 ' + (live.chatId || live.getCurrentChatId?.() || '없음') +
            ' · ' + s.provider + ' / ' + s.langs.join(', ') + ' / ' + s.aiContext +
            ' · ' + ui.profileName() + ' · ' + (s.aiLinked ? '연결 켬' : '연결 끔') +
            ' · ' + (forceSeparate || s.perEntry ? '엔트리별' : '중복 통합') + ' · ' + (s.includeSecondary ? '보조 포함' : '기본만');
    };
    ui.stamp = (t) => new Date(t).toLocaleString();
    /** Saves the shown results again after a tick or edit ('translate' or 'diag'). */
    ui.persist = (kind, row) => {
        if (!state.cache[kind] || state.loading) return;
        const item = state.cache[kind];
        const i = row ? state.rows.indexOf(row) : -1;
        if (i >= 0 && item.rows[i]?.uid === row.uid && item.rows.length === state.rows.length) item.rows[i] = plainRow(row);
        else item.rows = kind === 'translate' ? ui.plainRows() : ui.plainDiag(state.diag).rows;
        writeCacheSoon(state.book, state.cache);
    };
    /** Removes the saved result of one kind ('translate' or 'diag'). */
    ui.dropCache = (kind) => {
        const cache = state.cache, copy = { ...cache };
        delete copy[kind];
        return writeCache(state.book, copy).then(ok => { if (ok) delete cache[kind]; return ok; });
    };

    /** Drops cached suggestions the book no longer needs (already added, removed, entry gone). */
    function reconcileTranslate(rows) {
        const out = [];
        for (const r of rows || []) {
            const e = state.data?.entries?.[r.uid];
            if (!e) continue;
            const adds = {};
            const value = {};
            for (const [f, list] of Object.entries(r.adds || {})) {
                const have = new Set((e[f] || []).map(norm));
                const keep = list.filter((a) => !have.has(norm(a.t)));
                const v = r.value?.[f] != null ? splitInput(r.value[f]).filter((w) => !have.has(norm(w))).join(', ') : null;
                if (keep.length || v) { adds[f] = keep.length ? keep : list.filter((a) => splitInput(v).includes(a.t)); if (v != null) value[f] = v; }
            }
            if (Object.keys(adds).length) out.push({ ...r, adds, value: Object.keys(value).length ? value : null });
        }
        return out;
    }
    function reconcileDiag(rows) {
        const out = [];
        for (const r of rows || []) {
            const e = state.data?.entries?.[r.uid];
            if (!e) continue;
            const items = r.items.filter((it) => {
                const has = (e[it.f] || []).some((k) => norm(k) === norm(it.k));
                return it.op === 'add' ? !has : has;
            });
            if (items.length) out.push({ ...r, items });
        }
        return out;
    }

    ui.restoreFromCache = async (prefetched) => {
        const book = state.book;
        const generation = state.generation;
        const cache = prefetched ?? await loadCache(book);
        if (state.closed || state.book !== book || generation !== state.generation) return; // book switched meanwhile
        state.cache = cache;
        if (cache.translate) {
            state.missing = cache.translate.missing || [];
            state.rows = reconcileTranslate(cache.translate.rows);
            if (state.rows.length || state.missing.length) {
                ui.renderPreview();
                ui.status.textContent = `📌 마지막 결과를 불러왔어요 (${ui.stamp(cache.translate.time)}) — 엔트리 ${state.rows.length}개. ${cache.translate.status || ''}`;
            } else delete cache.translate;
        }
        if (cache.diag) {
            const rows = reconcileDiag(cache.diag.rows);
            if (rows.length) ui.renderDiag({ rows }, `📌 마지막 진단 결과를 불러왔어요 (${ui.stamp(cache.diag.time)}). ${cache.diag.summary || ''}`);
            else delete cache.diag;
        }
        if (!cache.translate && !cache.diag && cache.book) writeCache(book, cache); // nothing left → remove the file
    };

    // --- background jobs ---
    ui.beginJob = (kind) => {
        state.job = startJob(state.book, kind);
        ui.isCancelled.signal = state.job.controller.signal;
        ui.setBusy(true);
        return state.job;
    };
    ui.endJob = (job, doneText) => {
        job.done = true;
        job.text = doneText;
        if (!job.popupOpen) (job.failed || job.cancel || job.saveFailed ? toastr.warning : toastr.success)(doneText, `${job.book} · 백그라운드 작업 종료`, { timeOut: 10000 });
        if (state.job === job) ui.setBusy(false);
    };
    /** Re-opened while a job is running: show its progress and load the results once it finishes. */
    function attachToJob(job) {
        state.job = job;
        job.popupOpen = true;
        ui.setBusy(true);
        if (job.kind !== 'translate') showTab('d');
        const target = job.kind === 'translate' ? ui.status : ui.diagStatus;
        const tick = async () => {
            if (state.closed) { clearInterval(timer); return; }
            if (!job.done) { target.textContent = `⏳ 백그라운드에서 진행 중 — ${job.text || '준비 중'}`; return; }
            clearInterval(timer);
            ui.setBusy(false);
            await ui.restoreFromCache();
            ui.refreshResponses();
            target.textContent = job.text;
        };
        const timer = setInterval(tick, 500);
        tick();
    }

    ui.loadBook = async () => {
        const book = state.book, generation = state.generation = Symbol();
        state.loading = true;
        state.data = null;
        state.rosterId = null;
        state.cache = {};
        const valid = () => !state.closed && generation === state.generation;
        loading.hidden = false;
        loading.textContent = '로어북과 저장 기록을 불러오는 중…';
        for (const tab of Object.values(tabs)) tab.inert = true;
        try {
            const [data, cache] = await Promise.all([
                loadProtectedBook(book, () => c.loadWorldInfo(book), valid),
                loadCache(book),
            ]);
            if (!valid()) return;
            state.data = data;
            state.missing = [];
            state.picked.clear();
            ui.resetRoster();
            ui.resetTypes();
            ui.updateVisibility();
            state.rows = [];
            ui.renderPreview();
            ui.status.textContent = '';
            ui.renderPickList();
            ui.clearDiag();
            ui.clearWD();
            ui.refreshDiagBadge();
            await ui.restoreFromCache(cache);
            if (!valid()) return;
            loading.hidden = true;
            ui.refreshSnippet?.();
            if (jobRunning() && currentJob.book === state.book) attachToJob(currentJob);
        } catch (e) {
            if (valid()) {
                loading.replaceChildren('기록을 불러오지 못했어요. ', el('button', { type: 'button', class: 'menu_button', text: '다시 시도', onclick: () => ui.loadBook() }));
                state.data = null;
                state.rows = [];
                ui.renderPreview(); ui.clearDiag(); ui.clearWD();
                ui.reportError(e, '로딩 실패');
            }
        } finally {
            if (valid()) {
                state.loading = false;
                for (const tab of Object.values(tabs)) tab.inert = false;
            }
        }
    };

    // --- tabs ---
    ui.tabBtnD = el('div', { class: 'wikt-tabbtn', text: '진단', title: '채팅에서 안 걸리는 키워드 정리, 실제 표기 학습' });
    buildResults(ui);
    buildWikidata(ui);
    const tabs = { t: buildTranslateTab(ui) };
    // Leave hidden tabs unbuilt. Only retain the latest restored diagnosis until first use.
    let pendingDiag;
    ui.clearDiag = () => { pendingDiag = null; };
    ui.refreshDiagBadge = () => {};
    ui.renderDiag = (data, summary) => { pendingDiag = { data, summary }; };
    const tabBtns = { t: el('div', { class: 'wikt-tabbtn active', text: '번역' }), d: ui.tabBtnD, s: el('div', { class: 'wikt-tabbtn', text: '설정' }) };
    function showTab(which) {
        if (!tabs[which]) {
            const tab = which === 'd' ? buildDiagTab(ui) : buildSettingsTab(ui);
            tabs[which] = tab;
            tab.inert = !!state.loading;
            root.append(tab);
            if (which === 'd') {
                if (pendingDiag) ui.renderDiag(pendingDiag.data, pendingDiag.summary);
                pendingDiag = null;
                ui.setBusy(!!state.busy);
            }
        }
        for (const k of Object.keys(tabBtns)) {
            if (tabs[k]) tabs[k].style.display = which === k ? '' : 'none';
            tabBtns[k].classList.toggle('active', which === k);
        }
        if (which === 's') ui.fillProfiles();
        ui.updateVisibility();
        if (which === 'd') ui.diagBookLabel.textContent = state.book + (state.scope === 'pick' ? ` · 선택한 엔트리 ${state.picked.size}개` : ' · 전체 엔트리');
    }
    for (const k of Object.keys(tabBtns)) tabBtns[k].addEventListener('click', () => showTab(k));

    // theme: 기본 follows SillyTavern's theme, 라이트/다크 override its colors inside this window only
    const themeRadios = radios('wikt_theme', s.uiTheme || 'auto',
        Object.entries(UI_THEMES).map(([k, label]) => [k, label, k === 'auto' ? '실리태번 테마를 따라가요' : `${label} 모드`]),
        (k) => { s.uiTheme = k; save(); applyTheme(); });
    function applyTheme() {
        const theme = s.uiTheme || 'auto';
        for (const n of [root, root.closest('.popup')]) {
            if (!n) continue;
            n.classList.add('wikt-themed');
            n.dataset.wiktTheme = theme;
        }
    }
    const loading = el('p', { role: 'status', class: 'wikt-loading' });
    root.replaceChildren(
        el('div', { class: 'wikt-head' },
            el('h3', { text: '월드인포 키워드 번역' }),
            el('div', { class: 'wikt-seg wikt-seg-sm', role: 'radiogroup', 'aria-label': '화면 테마' }, themeRadios)),
        el('div', { class: 'wikt-tabs' }, tabBtns.t, tabBtns.d, tabBtns.s),
        loading,
        tabs.t,
    );

    lifecycle.onClosing = async () => {
        if (!await flushCache(state.book) && !await c.Popup.show.confirm('저장 실패', '저장되지 않은 결과가 있어요. 그래도 닫을까요?')) return false;
        const job = state.job;
        if (!job || job.done) return true;
        const what = job.kind === 'translate' ? '번역' : 'AI 진단';
        const answer = await c.callGenericPopup(
            `${what}이 아직 진행 중이에요. (${job.text || '준비 중'})<br><br>백그라운드에서 계속하면 창을 닫아도 진행되고, 끝나면 알림이 떠요. 다시 열면 결과가 그대로 있어요.`,
            c.POPUP_TYPE.TEXT, '', { okButton: '백그라운드에서 계속', cancelButton: '취소', customButtons: ['중지하고 닫기'] });
        if (answer === c.POPUP_RESULT.AFFIRMATIVE) { job.popupOpen = false; return true; }
        if (answer === 2) { job.cancel = true; job.controller.abort(); job.popupOpen = false; return true; }
        return false;
    };
    lifecycle.onClose = () => {
        state.closed = true;
        if (state.job && !state.job.done) state.job.popupOpen = false;
    };
    ui.updateVisibility();
    applyTheme();
    await ui.loadBook();
}
