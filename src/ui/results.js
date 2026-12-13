// Step 5 of the translate tab: result cards with their checks, editing, and applying.
import { langLabel } from '../constants.js';
import { detectLang, el, entryText, isRegexKey, markTerms, norm, splitInput } from '../core.js';
import { backOk, cmpOk, isSuspicious } from '../translate.js';
import { snippetLabel, snippetOf } from '../snippet.js';
import { step } from './controls.js';

// Capture a single token's boundaries once. Keep other edits, delimiters and spacing intact.
export function keywordSlot(value, word) {
    const reserved = new Set();
    let start = -1;
    for (const match of value.matchAll(/[^,，]+/gu)) {
        const token = match[0].trim();
        if (token !== word) reserved.add(norm(token));
        else if (start !== -1) return null;
        else start = match.index + match[0].indexOf(token);
    }
    if (start === -1) return null;
    const before = value.slice(0, start), after = value.slice(start + word.length);
    return next => {
        const text = next.trim();
        if (!text || /[,，]/u.test(text)) return { error: '쉼표 없이 키워드 하나를 입력해 주세요.' };
        if (text !== word && reserved.has(norm(text))) return { error: '이 칸에 이미 있는 키워드예요.' };
        return { text, value: before + text + after };
    };
}

// Bound the live DOM by both entry and keyword count. Each field keeps its
// complete editable value even when its individual cards span several pages.
const FIELD_LIMIT = 32;
export function resultPages(rows) {
    const pages = [];
    let page = [], cost = 0;
    for (const row of rows) {
        const n = Object.values(row.adds).reduce((sum, list) => sum + Math.min(FIELD_LIMIT, list.length), 0);
        if (page.length && (page.length >= 40 || cost + n > 64)) {
            pages.push(page);
            page = [];
            cost = 0;
        }
        page.push(row);
        cost += n;
    }
    if (page.length) pages.push(page);
    return pages;
}

function pager(label, count, page, go) {
    const button = (text, to) => el('button', { type: 'button', class: 'menu_button wikt-swap',
        text, disabled: to < 0 || to >= count, onclick: () => go(to) });
    return el('div', { class: 'wikt-pager' }, button('이전', page - 1),
        el('span', { text: label + ' ' + (page + 1) + ' / ' + count }), button('다음', page + 1));
}

export function buildResults(ui) {
    const { s, state } = ui;
    const preview = el('div', { class: 'wikt-preview' });
    const applyBtn = el('div', { class: 'menu_button menu_button_icon wikt-apply wikt-primary', style: 'display:none' }, el('i', { class: 'fa-solid fa-check' }), el('span', { text: '체크한 항목 적용' }));
    const clearTransBtn = el('div', { class: 'menu_button menu_button_icon', style: 'display:none', title: '저장된 번역 결과(미리보기)를 지워요. 로어북은 안 바뀌어요.' }, el('i', { class: 'fa-solid fa-eraser' }), el('span', { text: '결과 지우기' }));
    ui.busyButtons.push(applyBtn, clearTransBtn);

    // result filter: all / only the ones that need a look
    const filterAll = el('input', { type: 'radio', name: 'wikt_rfilter', value: 'all', checked: true });
    const filterWarn = el('input', { type: 'radio', name: 'wikt_rfilter', value: 'warn' });
    const filterAllText = el('span', { text: '전체' });
    const filterWarnText = el('span', { text: '확인 필요만' });
    const applyFilter = () => ui.renderPreview();
    filterAll.addEventListener('change', applyFilter);
    filterWarn.addEventListener('change', applyFilter);
    function updateResultCounts() {
        const warn = state.rows.filter(hasWarning).length;
        filterAllText.textContent = `전체 ${state.rows.length}`;
        filterWarnText.textContent = `확인 필요 ${warn}`;
    }
    const resultsSec = el('div', { class: 'wikt-results', style: 'display:none' },
        step(5, '결과 확인',
            el('div', { class: 'wikt-seg', role: 'radiogroup', 'aria-label': '결과 보기' },
                el('label', {}, filterAll, filterAllText), el('label', {}, filterWarn, filterWarnText)),
            preview),
        el('div', { class: 'wikt-bar' }, clearTransBtn, applyBtn));
    ui.resultsSec = resultsSec;

    function renderChecks(row, adds, inp, onChange) {
        const box = el('div', { class: 'wikt-checks' });
        function refresh(a, chip) {
            chip.replaceWith(makeChip(a));
            box.closest('.wikt-item')?.classList.toggle('has-warn', hasWarning(row));
            updateResultCounts();
        }
        const swapBtn = (text, onclick) => el('button', { type: 'button', class: 'menu_button wikt-swap', text, onclick });
        function beginEdit(a, chip, replacement) {
            const slot = keywordSlot(inp.value, a.t);
            if (!slot) {
                toastr.info('위 키워드 칸에서 이 단어가 삭제·변경됐거나 중복돼 있어요. 해당 칸을 확인해 주세요.');
                return;
            }
            const initial = a.t;
            const original = a.orig ?? initial;
            function setWord(next) {
                if (next.text === a.t) return;
                inp.value = next.value;
                a.t = next.text;
                if (a.t === original) delete a.orig;
                else a.orig = original;
                onChange();
            }
            if (replacement != null) {
                const next = slot(replacement);
                if (next.error) return toastr.info(next.error);
                setWord(next);
                refresh(a, chip);
                return;
            }
            const field = el('input', { type: 'text', class: 'text_pole wikt-inline-word', value: initial, 'aria-label': initial + ' 수정' });
            const error = el('small', { class: 'wikt-bad', role: 'alert' });
            const done = swapBtn('완료', () => field.blur());
            done.onmousedown = e => e.preventDefault();
            const head = chip.querySelector('.wikt-chiphead');
            head.replaceChildren(field, done);
            head.after(error);
            let cancelled = false;
            function sync() {
                const next = slot(field.value);
                error.textContent = next.error || '';
                field.setAttribute('aria-invalid', String(!!next.error));
                setWord(next.error ? slot(initial) : next);
            }
            field.oninput = sync;
            field.onkeydown = e => {
                if (e.isComposing || e.keyCode === 229 || !['Escape', 'Enter'].includes(e.key)) return;
                e.preventDefault();
                e.stopPropagation();
                cancelled = e.key === 'Escape';
                if (cancelled || !slot(field.value).error) field.blur();
            };
            field.onblur = () => {
                if (cancelled) setWord(slot(initial));
                else {
                    sync();
                    if (error.textContent) toastr.info(error.textContent + ' 이전 값으로 유지했어요.');
                }
                refresh(a, chip);
            };
            field.focus();
            field.select();
        }
        const makeChip = (a) => {
            const bad = isSuspicious(a);
            const meta = [el('span', { class: 'wikt-src', text: a.alias ? `← 본문에 적힌 ${a.alias}` : `← ${a.src}` })];
            const acts = [];
            if (a.hits != null && a.orig == null) meta.push(el('span', { class: a.hits ? 'wikt-ok' : 'wikt-src', text: `채팅 ${a.hits}회` }));
            if (a.unsure && a.orig == null) meta.push(el('span', { class: 'wikt-bad', text: 'AI가 확신 못함 — 후보 중 맞는 것만 남기세요' }));
            if (a.variant && !a.mismatch && a.orig == null) meta.push(el('span', { class: 'wikt-bad', text: '같은 원어의 다른 엔트리 표기 · ' + a.variant + ' (다른 뜻일 수 있어요)' }));
            if (a.mismatch && a.orig == null) meta.push(el('span', { class: 'wikt-bad', text: `표기 비교 · ${a.mismatch} (의역이면 달라도 괜찮아요)` }));
            // back-translation belongs to the original text; hide it while a swapped value is shown
            if (a.back != null && a.orig == null) meta.push(el('span', { class: backOk(a) ? 'wikt-ok' : (bad ? 'wikt-bad' : 'wikt-src'), text: `역번역: ${a.back || '(없음)'}` }));
            let chip;
            if (a.alt != null) {
                const label = s.provider === 'ai' ? 'Google' : 'AI';
                if (cmpOk(a)) meta.push(el('span', { class: 'wikt-ok', text: `${label}도 같음` }));
                else {
                    meta.push(el('span', { class: 'wikt-bad', text: `${label}: ${a.alt.join(' / ') || '(없음)'}` }));
                    for (const alt of a.alt.slice(0, 2)) acts.push(swapBtn(`${alt}(으)로 바꾸기`, () => beginEdit(a, chip, alt)));
                }
            }
            if (a.orig != null) {
                meta.push(el('span', { class: 'wikt-src', text: `원래: ${a.orig}` }));
                acts.push(swapBtn(`↩ 원래대로 (${a.orig})`, () => beginEdit(a, chip, a.orig)));
            }
            chip = el('div', { class: `wikt-chip ${bad ? 'is-bad' : 'is-ok'}` },
                el('div', { class: 'wikt-chiphead' }, el('span', { class: bad ? 'wikt-bad' : 'wikt-ok', text: bad ? '확인' : a.orig != null ? '수정됨' : '✔' }),
                    el('b', { text: a.t }), el('small', { class: 'wikt-tag', text: (a.langs || [a.lang]).map(langLabel).join(' · ') }),
                    el('button', { type: 'button', class: 'menu_button wikt-swap wikt-edit', text: '수정', 'aria-label': a.t + ' 수정', onclick: () => beginEdit(a, chip) })),
                el('small', { class: 'wikt-chipmeta' }, meta),
                acts.length ? el('div', { class: 'wikt-chipacts' }, acts) : null);
            return chip;
        };
        const count = Math.ceil(adds.length / FIELD_LIMIT);
        function show(page) {
            const fragment = document.createDocumentFragment();
            if (count > 1) fragment.append(pager('키워드', count, page, show));
            for (const a of adds.slice(page * FIELD_LIMIT, (page + 1) * FIELD_LIMIT)) fragment.append(makeChip(a));
            if (count > 1) fragment.append(pager('키워드', count, page, show));
            box.replaceChildren(fragment);
            if (box.isConnected) box.scrollIntoView({ block: 'start' });
        }
        show(0);
        return box;
    }

    const hasWarning = r => Object.values(r.adds).some(items => items.some(isSuspicious));
    ui.renderPreview = () => {
        ui.showRetry();
        preview.replaceChildren();
        for (const row of state.rows) delete row.cb;
        const has = state.rows.length > 0;
        applyBtn.style.display = has ? '' : 'none';
        clearTransBtn.style.display = has ? '' : 'none';
        resultsSec.style.display = has ? '' : 'none';
        if (!has) return;
        const master = el('input', { type: 'checkbox', checked: state.rows.every((r) => r.checked !== false) });
        master.addEventListener('change', () => {
            for (const r of state.rows) { r.checked = master.checked; if (r.cb) r.cb.checked = master.checked; }
            ui.persist('translate');
        });
        preview.append(el('label', { class: 'wikt-master' }, master, ' 전체 체크 (숨겨진 결과 포함)'));
        const visible = filterWarn.checked ? state.rows.filter(hasWarning) : state.rows;
        const pages = resultPages(visible);
        const panel = el('div', { class: 'wikt-preview-page' });
        let current = [];
        function show(page) {
            for (const row of current) delete row.cb;
            current = pages[page];
            const fragment = document.createDocumentFragment();
            if (pages.length > 1) fragment.append(pager('결과', pages.length, page, show));
            for (const row of current) fragment.append(renderRow(row));
            if (pages.length > 1) fragment.append(pager('결과', pages.length, page, show));
            panel.replaceChildren(fragment);
            if (panel.isConnected) preview.scrollIntoView({ block: 'start' });
        }
        if (pages.length) show(0);
        preview.append(panel);
        updateResultCounts();
        function renderRow(r) {
            const e = state.data.entries[r.uid];
            const cb = el('input', { type: 'checkbox', checked: r.checked !== false });
            cb.addEventListener('change', () => {
                r.checked = cb.checked;
                master.checked = cb.checked && state.rows.every(row => row.checked !== false);
                ui.persist('translate', r);
            });
            r.cb = cb;
            const item = el('div', { class: 'wikt-item' },
                el('label', { class: 'wikt-itemhead' }, cb, el('b', { text: r.title })),
                seenBox(e, r),
                el('small', { class: 'wikt-keys', text: `기존 키워드: ${(e?.key || []).join(', ') || '없음'}` }));
            for (const [f, adds] of Object.entries(r.adds)) {
                const inp = el('input', { class: 'text_pole', type: 'text', value: r.value?.[f] ?? adds.map((a) => a.t).join(', ') });
                const remember = () => { (r.value ??= {})[f] = inp.value; ui.persist('translate', r); };
                inp.addEventListener('input', remember);
                item.append(el('div', { class: 'wikt-addrow' }, el('small', { text: f === 'key' ? '+ 추가 키워드' : '+ 보조 키워드' }), inp));
                const checks = renderChecks(r, adds, inp, remember);
                item.append(checks);
            }
            if (hasWarning(r)) item.classList.add('has-warn');
            return item;
        }

    };

    /** The entry text next to its proposals, with the names we looked for marked, so they're easy to compare. */
    function seenBox(e, r) {
        const text = entryText(e);
        if (!text) return el('small', { class: 'wikt-note', text: '본문 없음' });
        const mode = r.seen?.mode || 'none';
        const n = r.seen?.chars || s.contentChars;
        const cfg = r.seen?.snippet || { by: 'chars', start: 0, chars: n, sections: [] };
        const label = mode === 'full' ? (r.seen.length == null ? '현재 본문 (과거 전송 범위 미상)' : '전문 전송 범위 · 앞 ' + r.seen.length + '자 / 현재 ' + text.length + '자')
            : mode === 'snippet' ? `AI가 읽은 본문 (${snippetLabel(cfg)})`
                : mode === 'keywords' ? `본문 앞 ${n}자 · AI에게는 안 보냈어요`
                    : `본문 앞 ${n}자 · 번역기에는 안 보냈어요`;
        let terms;
        const quote = el('div', { class: 'wikt-quote' });
        const short = mode === 'full' ? text.slice(0, r.seen.length) : mode === 'snippet' ? snippetOf(text, cfg) : text.slice(0, n);
        const show = (full) => {
            terms ??= [...new Set([r.title, ...(e.key || []), ...Object.values(r.adds).flat().flatMap((a) => [a.src, a.t])]
                .map((x) => String(x || '').trim()).filter((x) => x && x !== '본문' && !isRegexKey(x)))];
            quote.replaceChildren(...markTerms(full ? text : short, terms));
            if (!full && short.length < text.length) quote.append(' …');
        };

        const more = short.length < text.length
            ? el('span', { class: 'menu_button wikt-swap', text: '전체 보기', onclick: () => { const full = more.textContent === '전체 보기'; show(full); more.textContent = full ? '접기' : '전체 보기'; } })
            : null;
        const details = el('details', { class: 'wikt-seen' }, el('summary', { text: label }), quote, more);
        details.addEventListener('toggle', () => { if (details.open && !quote.childNodes.length) show(false); });
        return details;
    }

    clearTransBtn.addEventListener('click', async () => {
        if (ui.blocked()) return;
        ui.setBusy(true);
        const label = clearTransBtn.lastElementChild;
        label.textContent = '지우는 중…';
        resultsSec.inert = true;
        try {
            if (!await ui.dropCache('translate')) return;
            ui.clearResponses();
            state.rows = []; state.missing = [];
            ui.renderPreview();
            ui.status.textContent = '저장된 번역 결과를 지웠어요.';
        } finally {
            label.textContent = '결과 지우기';
            resultsSec.inert = false;
            ui.setBusy(false);
        }
    });

    applyBtn.addEventListener('click', async () => {
        if (ui.blocked() || !state.rows.length) return;
        const ops = [];
        for (const r of state.rows) {
            if (r.checked === false) continue;
            for (const [f, adds] of Object.entries(r.adds)) {
                const langByWord = new Map((r.adds[f] || []).map((a) => [a.t, a.lang]));
                for (const k of splitInput(r.value?.[f] ?? adds.map(a => a.t).join(', '))) ops.push({ uid: r.uid, f, op: 'add', k, lang: langByWord.get(k) || detectLang(k) });
            }
        }
        const hidden = state.rows.filter(row => row.checked !== false &&
            (!preview.contains(row.cb || null) || Object.values(row.adds).some(list => list.length > FIELD_LIMIT))).length;
        if (hidden && !await ui.c.Popup.show.confirm('화면 밖 결과 포함', '체크한 엔트리 중 ' + hidden + '개에 다른 페이지의 결과가 있어요. 모두 포함해 적용할까요?')) return;
        if (ui.blocked()) return;
        const label = applyBtn.lastElementChild;
        label.textContent = '적용 중…';
        resultsSec.inert = true;
        await ui.applyChanges(ops, '추가할 키워드가 없어요.', '저장 실패', (res) => {
            if (!ui.toastAdded(res)) return;
            state.rows = state.rows.filter(row => row.checked === false);
            if (state.rows.length || state.missing?.length) ui.persist('translate');
            else ui.dropCache('translate');
            ui.renderPreview();
            ui.renderPickList();
            ui.status.textContent = '적용 완료! 잘못됐으면 "마지막 작업 되돌리기"를 눌러주세요. (창을 닫거나 새로고침해도 돼요)';
            ui.refreshDiagBadge();
        }).finally(() => {
            resultsSec.inert = false;
            label.textContent = '체크한 항목 적용';
        });
    });
}
