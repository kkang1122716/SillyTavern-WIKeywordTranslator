// Translate tab, steps 1–4: which entries, which languages, how, check and run.
import { AI_CONTEXTS, AI_CONTEXT_SHORT, AI_SYSTEM, LANGS, PROVIDER_CARDS, langLabel } from '../constants.js';
import { RE_HAN, RE_LETTER, alreadyInLang, chatMessages, cleanResult, countHits, detectLang, el, entryText, entryTitle, speed, hasKeywords, isRegexKey, keyFields, norm, save, titleKeyword } from '../core.js';
import { extractAliases } from '../names.js';
import { snippetConfig, snippetLabel } from '../snippet.js';
import { chooseEmptyEntries, hasBody } from './empty-content.js';
import { buildTypes } from './types.js';
import { buildSnippetPicker } from './snippet-picker.js';
import { flushCache, writeCache } from '../store.js';
import { responseDetails, startDetails } from './response-details.js';
import { makePlan } from '../parallel.js';
import { getProfiles, aiTranslateList, aiTranslateNeed, buildAIChunks, buildAIPrompt, eachAdd, freeTranslate, freeTranslateNeed, isSuspicious, makeLinkContext, markInconsistent, markVariants, rosterLookup } from '../translate.js';
import { checkSetting, fold, langChecks, radios, selectSetting, step } from './controls.js';

export function buildTranslateTab(ui) {
    const { c, s, state, books } = ui;
    const updateVisibility = () => ui.updateVisibility();

    // ===== step 1: entries =====
    const bookSel = el('select', { class: 'text_pole' }, books.map((b) => el('option', { value: b, text: b })));
    bookSel.value = state.book;
    ui.bookSel = bookSel;

    const scopeAll = el('input', { type: 'radio', name: 'wikt_scope', value: 'all', checked: true });
    const scopePick = el('input', { type: 'radio', name: 'wikt_scope', value: 'pick' });
    const scopeSeg = el('div', { class: 'wikt-seg', role: 'radiogroup', 'aria-label': '범위' },
        el('label', {}, scopeAll, el('span', { text: '전체 엔트리' })),
        el('label', {}, scopePick, el('span', { text: '골라서' })));
    const filterInput = el('input', { class: 'text_pole', type: 'search', placeholder: '엔트리 검색' });
    const pickList = el('div', { class: 'wikt-picklist' });
    const pickCount = el('small', {});
    const pickBox = el('div', { class: 'wikt-pickbox', style: 'display:none' },
        el('div', { class: 'wikt-row' }, filterInput,
            el('div', { class: 'menu_button', text: '전체 선택', onclick: () => setAllPicked(true) }),
            el('div', { class: 'menu_button', text: '전체 해제', onclick: () => setAllPicked(false) }),
            pickCount),
        pickList);
    const secCb = checkSetting(s, 'includeSecondary', updateVisibility);
    const aliasCb = checkSetting(s, 'aliasFromContent', updateVisibility);

    // ===== step 2: languages =====
    const langBoxes = langChecks(s, 'langs', updateVisibility);

    // ===== step 3: how =====
    const provCards = Object.entries(PROVIDER_CARDS).map(([k, [name, cost]]) => {
        const r = el('input', { type: 'radio', name: 'wikt_prov', value: k, checked: s.provider === k });
        r.addEventListener('change', () => { if (r.checked) { s.provider = k; save(); updateVisibility(); } });
        return el('label', { class: 'wikt-optcard' }, r, el('span', { class: 'wikt-optname', text: name }), el('small', { class: 'wikt-tag', text: cost }));
    });
    const hintArea = el('textarea', { class: 'text_pole', rows: 2, placeholder: '예: 한국 무협 세계관. 인물·문파 이름은 한자 표기로.', value: s.aiHint });
    hintArea.addEventListener('input', () => { s.aiHint = hintArea.value; save(); updateVisibility(); });
    // what the AI gets to see when translating
    const ctxRadios = radios('wikt_ctx', s.aiContext, Object.entries(AI_CONTEXTS).map(([k, label]) => [k, AI_CONTEXT_SHORT[k], label]),
        (k) => { s.aiContext = k; save(); updateVisibility(); });
    const picker = buildSnippetPicker(ui, () => updateSummaries());
    const snippetBox = picker.box;
    ui.refreshSnippet = () => { if (s.aiContext === 'snippet') picker.refresh(); };
    // experimental: keywords only first, content only for the keywords the AI was unsure about
    const cheapCb = checkSetting(s, 'cheapRetry', updateVisibility);
    const cheapBox = el('label', { class: 'wikt-check' }, cheapCb, el('span', {}, el('span', { text: '저렴하게 (실험판)' }),
        el('small', { class: 'wikt-note', text: '먼저 키워드만 보내서 번역하고, AI가 불확실하다고 표시한 후보에만 본문을 붙여 다시 물어봐요. 실패나 빈 답은 직접 재시도할 수 있어요. AI가 틀렸는데 헷갈린다고 안 하면 그대로 남을 수 있어요.' })));
    const ctxNote = el('small', { class: 'wikt-note' });
    const linkCb = checkSetting(s, 'aiLinked', updateVisibility);
    const roster = el('select', { class: 'text_pole', 'aria-label': '상시 명부 참고' });
    const rosterBox = el('div', {},
        el('div', { class: 'wikt-label', text: '상시 명부 참고 (선택)' }), roster,
        el('small', { class: 'wikt-note', text: '선택한 파란불은 번역하지 않아요. 키워드만 모드에서도 일치하는 명부 구절과 주변 설명을 AI에 보내요. 입력 비용이 늘 수 있어요.' }));
    ui.resetRoster = () => {
        const options = ui.entriesOf(state.data).filter(e => e.constant && entryText(e));
        roster.replaceChildren(el('option', { value: '', text: options.length ? '참고 안 함' : '참고할 파란불 없음' }),
            ...options.map(e => el('option', { value: String(e.uid), text: entryTitle(e) + ' (#' + e.uid + ')' })));
        roster.value = '';
        roster.disabled = !options.length;
    };
    roster.addEventListener('change', () => {
        state.rosterId = roster.value || null;
        state.picked.delete(state.rosterId);
        ui.renderPickList();
        ui.updateVisibility();
    });
    const selfCheckBox = el('label', { class: 'wikt-check' }, checkSetting(s, 'aiSelfCheck', updateVisibility),
        el('span', {}, el('span', { text: '출력 전 자체 검수' }),
            el('small', { class: 'wikt-note', text: '같은 AI 요청에서 키워드 누락과 잘못된 후보를 점검해요. 검수 지침만큼 입력 토큰이 늘어요.' })));
    const separateCb = checkSetting(s, 'perEntry');
    const ctxBox = el('div', { class: 'wikt-ctxbox' },
        el('div', { class: 'wikt-label', text: 'AI에게 보낼 정보' }),
        el('div', { class: 'wikt-seg', role: 'radiogroup', 'aria-label': 'AI에게 보낼 정보' }, ctxRadios),
        snippetBox,
        ctxNote,
        cheapBox,
        rosterBox,
        el('label', { class: 'wikt-check' }, separateCb,
            '같은 단어도 엔트리별로 구분 (AI 번역·비교 비용 증가 가능)'),
        el('label', { class: 'wikt-check' }, linkCb, el('span', {}, el('span', { text: '엔트리 연결 고려' }),
            el('small', { class: 'wikt-note', text: '로어북 전체 목록 + 이 엔트리가 언급하는 다른 엔트리 + 이미 정한 번역을 같이 보내서, 서로 연결된 이름을 일관되게 번역해요 (예: 화산 → 华山이면 화산파 → 华山派). 많이 언급되는 엔트리부터 번역해요. 요청마다 목록이 붙어서 토큰이 조금 늘어요.' }))));
    const hintBox = el('div', { class: 'wikt-hint' }, el('div', { class: 'wikt-label', text: '세계관 메모 (선택)' }), hintArea);
    const aiInfo = el('small', { class: 'wikt-note' });

    // ===== step 4: checks and run =====
    const backCb = checkSetting(s, 'verifyBack', updateVisibility);
    const backSel = selectSetting(s, 'backProvider', [['free', '무료 번역기로 (토큰 0)'], ['ai', 'AI로 (토큰 소모)']], updateVisibility);
    const cmpCb = checkSetting(s, 'verifyCompare', updateVisibility);
    const cmpLabelText = el('span', {});

    const status = el('div', { class: 'wikt-status' });
    ui.status = status;
    const retry = el('button', { type: 'button', class: 'menu_button', text: '실패·미번역만 재시도', onclick: () => run('missing') });
    const selected = el('button', { type: 'button', class: 'menu_button', text: '체크한 엔트리 재번역', onclick: () => run('selected') });
    const responses = responseDetails(ui);
    const failureTitle = el('summary');
    const failureList = el('div', { class: 'wikt-failure-list' });
    const failures = el('details', { class: 'wikt-failures' }, failureTitle, failureList);
    let shownFailures;
    function renderFailures() {
        if (!failures.open) {
            if (shownFailures && shownFailures !== state.missing) {
                failureList.replaceChildren();
                shownFailures = null;
            }
            return;
        }
        if (shownFailures === state.missing) return;
        const items = shownFailures = state.missing || [];
        failureList.replaceChildren();
        let index = 0;
        const more = el('button', { type: 'button', class: 'menu_button wikt-swap', onclick: next });
        function next() {
            more.remove();
            const page = document.createDocumentFragment();
            for (const [uid, lang, word, , reason] of items.slice(index, index + 40)) {
                const entry = state.data?.entries?.[uid];
                page.append(el('div', { class: 'wikt-failure' },
                    el('b', { text: word }),
                    el('span', { class: 'wikt-bad', text: reason || '이전 기록에 사유 없음' }),
                    el('small', { text: [langLabel(lang), '#' + uid, entry && entryTitle(entry)].filter(Boolean).join(' · ') })));
            }
            index += 40;
            if (index < items.length) {
                more.textContent = '더 보기 · 남은 항목 ' + (items.length - index);
                page.append(more);
            }
            failureList.append(page);
        }
        next();
    }
    failures.ontoggle = renderFailures;
    ui.showRetry = () => {
        ui.refreshResponses();
        failures.hidden = !state.missing?.length;
        if (failures.hidden) {
            failures.open = false;
            failureList.replaceChildren();
            shownFailures = null;
        } else {
            failureTitle.textContent = '실패·미번역 사유 보기 · ' + state.missing.length + '건';
            renderFailures();
        }
        retry.hidden = !state.missing?.length;
        retry.style.display = retry.hidden ? 'none' : '';
        selected.style.display = state.rows.length ? '' : 'none';
    };
    ui.showRetry();
    const runBtn = el('div', { class: 'menu_button menu_button_icon wikt-primary' }, el('i', { class: 'fa-solid fa-magnifying-glass' }), el('span', { text: '스캔 & 번역' }));
    const stopBtn = el('div', { class: 'menu_button', text: '중지', style: 'display:none' });
    const undoBtn = el('div', { class: 'menu_button menu_button_icon', title: '마지막 작업(추가/삭제)을 취소해요. 창을 닫거나 새로고침해도 기록이 남아요.' }, el('i', { class: 'fa-solid fa-rotate-left' }), el('span', { text: '되돌리기' }));
    ui.busyButtons.push(runBtn, undoBtn);
    ui.stopButtons.push(stopBtn);
    stopBtn.addEventListener('click', ui.onStop);
    undoBtn.addEventListener('click', ui.onUndo);

    // AI is used for translating (main or cross-check) / at all (incl. AI back-translation)
    const aiTranslates = () => s.provider === 'ai' || (s.verifyCompare && s.provider !== 'ai');
    const types = buildTypes(ui, aiTranslates);
    ui.updateTypeSummary = updateSummaries;
    ui.translationScope = () => ui.translateTargets().filter(types.allowed);
    const snippetText = () => (s.aiContext === 'snippet' ? ` ${snippetLabel()}` : '');
    const cheapOn = () => s.cheapRetry && s.aiContext !== 'keywords';
    ui.updateVisibility = () => {
        types.refresh();
        selfCheckBox.style.display = aiTranslates() ? '' : 'none';
        separateCb.checked = types.enabled() || s.perEntry;
        separateCb.disabled = types.enabled();
        updateSummaries();
        const otherIsAI = s.provider !== 'ai';
        cmpLabelText.textContent = otherIsAI
            ? ' 교차 비교: AI 번역과 비교해서 다른 것만 ⚠️ (AI 토큰 소모)'
            : ' 교차 비교: Google 번역과 비교해서 다른 것만 ⚠️ (무료)';
        backSel.style.display = s.verifyBack ? '' : 'none';
        const usesAI = aiTranslates() || (s.verifyBack && s.backProvider === 'ai');
        hintBox.style.display = usesAI ? '' : 'none';
        aiInfo.textContent = usesAI ? `AI 연결: ${ui.profileName()}${aiTranslates() && s.aiParallel > 1 ? ' · 동시 ' + s.aiParallel + '개' + (s.aiDistribute ? ' 분산' : '') : ''} · 바꾸려면 설정 탭` : '';
        snippetBox.style.display = s.aiContext === 'snippet' ? '' : 'none';
        rosterBox.style.display = aiTranslates() || state.rosterId ? '' : 'none';
        cheapBox.style.display = s.aiContext === 'keywords' ? 'none' : '';
        ui.refreshSnippet();
        ctxBox.classList.toggle('wikt-dim', !aiTranslates());
        ctxNote.textContent = !aiTranslates()
            ? 'Google/Bing은 키워드를 한 단어씩 따로 번역해서 이 선택이 적용되지 않아요. 고유명사가 중요하면 번역 방식을 AI로 바꾸거나 교차 비교(AI)를 켜 주세요.'
            : ({
                keywords: '가장 저렴해요. 제목과 같은 엔트리의 다른 키워드로만 뜻을 추측해서, 소리만 같은 한자(기사 → 記事/騎士)를 헷갈릴 수 있어요.',
                snippet: '엔트리 설명 앞부분을 근거로 써요. 보통 이 정도면 고유명사를 잘 잡아요. 토큰은 키워드만보다 몇 배 늘어요.',
                full: '긴 본문은 기본적으로 뒷부분이 생략돼요. 고급 설정에서 분할 전송할 수 있어요. (본문은 AI 연결로만 가고 구글/빙으로는 절대 안 가요)',
            })[s.aiContext];
    };
    // one-line summaries shown on folded sections and above the run button
    const aiFoldSum = el('small', { class: 'wikt-foldsum' });
    const verifyFoldSum = el('small', { class: 'wikt-foldsum' });
    const runSum = el('div', { class: 'wikt-runsum' });
    function updateSummaries() {
        aiFoldSum.textContent = aiTranslates()
            ? [AI_CONTEXT_SHORT[s.aiContext] + snippetText(), cheapOn() ? '저렴하게(실험판)' : null,
                s.aiSelfCheck ? '자체 검수 켬' : null, `연결 고려 ${s.aiLinked ? '켬' : '끔'}`, s.aiHint.trim() ? '메모 있음' : null].filter(Boolean).join(' · ')
            : 'AI 번역이나 AI 교차 비교를 쓸 때만 적용돼요';
        verifyFoldSum.textContent = [s.verifyBack ? `역번역 ${s.backProvider === 'ai' ? 'AI' : '무료'}` : '역번역 끔',
            `교차 비교 ${s.verifyCompare ? '켬' : '끔'}`].join(' · ');
        const langs = LANGS.filter((l) => s.langs.includes(l.code)).map((l) => l.label.replace('중국어 ', ''));
        const who = state.scope === 'pick' ? `선택한 엔트리 ${state.picked.size}개` : '전체 엔트리';
        const how = PROVIDER_CARDS[s.provider]?.[0] + (s.provider === 'ai' ? ` (${AI_CONTEXT_SHORT[s.aiContext]}${snippetText()}${cheapOn() ? ', 저렴하게' : ''})` : '');
        runSum.replaceChildren(
            el('div', {}, el('b', { text: who }), langs.length ? `에 ${langs.join('·')} 키워드를 더해요.` : '. 추가할 언어를 골라 주세요.'),
            el('small', { class: 'wikt-note', text: [how, types.enabled() ? '종류별 번역 · ' + types.summarize(ui.translateTargets()) : null, state.rosterId ? (aiTranslates() ? '상시 명부 참고' : '명부 번역 제외') : null, s.includeConstant ? '파란불 포함' : '파란불 제외', s.includeSecondary ? '보조 키워드 포함' : null, s.aliasFromContent ? '본문 속 자·호 찾기' : null, verifyFoldSum.textContent].filter(Boolean).join(' · ') }));
    }

    const tab = el('div', { class: 'wikt-tab' },
        el('div', { class: 'wikt-config' },
            step(1, '어떤 엔트리를',
                el('div', { class: 'wikt-label', text: '로어북' }), bookSel,
                scopeSeg,
                pickBox,
                el('label', { class: 'wikt-check' }, secCb, el('span', { text: '보조 키워드(Optional Filter)도 번역' })),
                el('label', { class: 'wikt-check' }, aliasCb, el('span', {}, el('span', { text: '본문에서 자·호 같은 다른 이름도 찾기 (토큰 0)' }),
                    el('small', { class: 'wikt-note', text: '"자는 하늘(天空)", "호: 나무", "字天空", 이름 옆 괄호 속 한자 같은 표기를 규칙으로 찾아서 결과에 같이 보여줘요.' }))),
                el('small', { class: 'wikt-note', text: '파란불 포함 여부는 설정 탭에서 바꿔요. 진단은 항상 제외해요. 정규식 키워드는 번역하지 않아요. 로어북과 범위(전체/선택)는 진단 탭에도 똑같이 적용돼요.' })),
            step(2, '어떤 언어를 더할까요',
                el('div', { class: 'wikt-chips' }, LANGS.map((l, i) => el('label', { class: 'wikt-chipsel' }, langBoxes[i], el('span', { text: l.label }))))),
            step(3, '어떻게 번역할까요',
                el('div', { class: 'wikt-optcards', role: 'radiogroup', 'aria-label': '번역 방식' }, provCards),
                fold('AI 옵션', aiFoldSum, types.box, selfCheckBox, ctxBox, hintBox, aiInfo)),
            step(4, '확인하고 실행',
                fold('검증', verifyFoldSum,
                    el('label', { class: 'wikt-check' }, backCb, el('span', { text: '역번역으로 확인' })), backSel,
                    el('label', { class: 'wikt-check' }, cmpCb, cmpLabelText)),
                runSum),
            el('div', { class: 'wikt-bar' }, undoBtn, stopBtn, runBtn)),
        status, failures, responses,
        el('div', { class: 'wikt-row wikt-retry' }, retry, selected),
        ui.resultsSec,
        ui.wdSection,
    );

    // --- entry picking ---
    const matchesFilter = (e) => {
        const q = norm(filterInput.value);
        return !q || norm(`${entryTitle(e)} ${(e.key || []).join(' ')}`).includes(q);
    };
    ui.renderPickList = () => {
        pickList.replaceChildren();
        if (state.scope !== 'pick') return;
        for (const e of ui.translationPool()) {
            if (!matchesFilter(e)) continue;
            const cb = el('input', { type: 'checkbox', checked: state.picked.has(String(e.uid)) });
            cb.addEventListener('change', () => { cb.checked ? state.picked.add(String(e.uid)) : state.picked.delete(String(e.uid)); updatePickCount(); });
            pickList.append(el('label', { class: 'wikt-pick' }, cb, ' ', el('span', { text: entryTitle(e) }),
                e.constant ? el('small', { class: 'wikt-tag', text: '항상켜짐' }) : null,
                el('small', { class: 'wikt-keys', text: (e.key || []).join(', ') })));
        }
        updatePickCount();
    };
    function setAllPicked(v) {
        for (const e of ui.translationPool()) {
            if (!matchesFilter(e)) continue;
            v ? state.picked.add(String(e.uid)) : state.picked.delete(String(e.uid));
        }
        ui.renderPickList();
    }
    const updatePickCount = () => { pickCount.textContent = `${state.picked.size}개 선택`; types.refresh(); updateSummaries(); ui.refreshSnippet(); };
    const onScope = () => { state.scope = scopePick.checked ? 'pick' : 'all'; pickBox.style.display = state.scope === 'pick' ? '' : 'none'; ui.renderPickList(); types.refresh(); updateSummaries(); ui.refreshSnippet(); };
    scopeAll.addEventListener('change', onScope);
    scopePick.addEventListener('change', onScope);
    filterInput.addEventListener('input', ui.renderPickList);
    bookSel.addEventListener('change', async () => {
        const next = bookSel.value;
        state.loading = true;
        if (!await flushCache(state.book)) {
            state.loading = false;
            bookSel.value = state.book;
            return;
        }
        if (next !== bookSel.value) return;
        state.book = next;
        await ui.loadBook();
    });

    /** Source words to translate for a field. An entry with no keywords uses its title, and the result goes to the primary keywords. */
    function sourcesOf(e, f) {
        if (hasKeywords(e)) return e[f] || [];
        if (f !== 'key') return [];
        const t = titleKeyword(e);
        return t ? [t] : [];
    }

    // ===== translate =====
    runBtn.addEventListener('click', () => run('all'));
    async function run(action) {
        if (ui.blocked()) return;
        try { await translate(action); }
        catch (e) {
            ui.reportError(e, '번역 처리 실패');
            if (state.job && !state.job.done) {
                state.job.failed = true;
                status.textContent = '번역 처리 실패';
                ui.endJob(state.job, status.textContent);
            }
        }
    }
    async function translate(action) {
        if (ui.blocked()) return;
        const langs = langBoxes.filter((x) => x.checked).map((x) => x.value);
        if (!langs.length) { toastr.warning('추가할 언어를 하나 이상 골라주세요.'); return; }
        if (!state.data) await ui.loadBook();
        const fields = keyFields(s.includeSecondary);
        const chosen = new Set(state.rows.filter(r => r.checked !== false).map(r => r.uid));
        // The first three fields identify a target. Older caches lack size and/or reason.
        const missing = new Map((state.missing || []).map(item => [JSON.stringify(item.slice(0, 3)), item]));
        const retrySizes = action === 'missing' ? new Map() : null;
        const pendingIds = new Set((state.missing || []).map(item => item[0]));
        const typed = types.enabled();
        const scope = ui.translateTargets().filter(e => action === 'selected' ? chosen.has(String(e.uid)) :
            action === 'missing' ? pendingIds.has(String(e.uid)) : true);
        const eligible = typed ? scope.filter(types.allowed) : scope;
        if (!eligible.length) { toastr.info('번역 대상이 없어요. 선택 범위, 종류별 제외와 파란불 설정을 확인해 주세요.'); return; }
        const empty = eligible.filter(e => !hasBody(e));
        const included = await chooseEmptyEntries(c, empty);
        if (!included) return;
        const allowedBody = e => hasBody(e) || included.has(String(e.uid));
        const filtered = empty.length ? eligible.filter(allowedBody) : eligible;
        if (!filtered.length) { toastr.info('본문 없는 항목을 제외해 보낼 대상이 없어요.'); return; }
        const targets = typed ? filtered.map(types.decorate) : filtered;
        const typeSummary = typed ? '종류별 번역 · ' + types.summarize(scope.filter(allowedBody)) : '';
        if (action === 'selected' && targets.length && !await c.Popup.show.confirm('재번역', '현재 범위에서 체크한 엔트리의 결과와 편집값을 새 결과로 교체할까요?')) return;

        const separate = typed || s.perEntry && (s.provider === 'ai' || s.verifyCompare);
        const idFor = (e, word) => separate ? word + '\0' + e.uid : word;
        const need = new Map(langs.map((l) => [l, new Map()]));
        const jobs = [];
        for (const e of targets) {
            for (const f of fields) {
                for (const kw of sourcesOf(e, f)) {
                    const k = String(kw).trim();
                    if (!k || isRegexKey(k) || !RE_LETTER.test(k)) continue;
                    for (const l of langs) {
                        const tuple = [String(e.uid), l, k];
                        if (alreadyInLang(k, l) || (action === 'missing' && !missing.has(JSON.stringify(tuple)))) continue;
                        if (retrySizes) {
                            const key = l + '\0' + idFor(e, k);
                            const prior = missing.get(JSON.stringify(tuple))?.[3];
                            if (prior) retrySizes.set(key, Math.min(prior, retrySizes.get(key) ?? Infinity));
                        }
                        jobs.push(tuple);
                        if (!need.get(l).has(idFor(e, k))) need.get(l).set(idFor(e, k), e);
                    }
                }
            }
        }
        const total = [...need.values()].reduce((a, m) => a + m.size, 0);
        // other names written in the content (자·호…), no tokens; Chinese spellings only when a Chinese/Japanese target is chosen
        const aliasesOf = new Map();
        if (s.aliasFromContent && action !== 'missing') {
            const wantHan = langs.some((l) => l.startsWith('zh') || l === 'ja');
            for (const e of targets) {
                if (typed && !['person', 'other'].includes(e.wiktKind)) continue;
                const list = extractAliases(e, [entryTitle(e), titleKeyword(e), ...(e.key || [])])
                    .filter((x) => wantHan || !RE_HAN.test(x.t));
                if (list.length) aliasesOf.set(String(e.uid), list);
            }
        }
        if (action !== 'missing' && !total && !aliasesOf.size && !targets.some(e => !hasKeywords(e) && titleKeyword(e))) { toastr.info('번역이 필요한 키워드가 없어요. 이미 해당 언어로 되어 있어요.'); return; }

        if (action === 'missing' && !total) { toastr.info('기존 결과의 언어와 범위, 보조 키워드 설정을 확인해 주세요.'); return; }
        const provider = s.provider;
        const freeProv = provider === 'ai' ? 'google' : provider;
        const aiMain = provider === 'ai';
        const { verifyCompare, verifyBack } = s;
        const aiCompare = verifyCompare && !aiMain;
        const aiBack = verifyBack && s.backProvider === 'ai';
        const backProfile = s.aiProfile;
        const plan = total && (aiMain || aiCompare) ? makePlan(s, getProfiles(), (limit, retrying) => {
            toastr.warning('요청 제한 감지 · 동시 최대 ' + limit + '개' + (retrying ? ' · 대기 후 해당 묶음만 한 번 재시도해요.' : ' · 새 요청을 멈춰요.'));
        }) : null;
        const cheap = aiMain && cheapOn() && !retrySizes;
        if (plan) {
            plan.tokens = speed('aiOutputTokens');
            plan.retrySizes = retrySizes;
        }
        const parallel = plan?.ids.length > 1 ? '동시 최대 ' + plan.ids.length + '개 · ' + plan.names.join(' / ') : '';
        // link context is built from the whole book (not just the selected entries), so relations outside the scope still help
        const reference = state.rosterId && (aiMain || aiCompare) ? state.data.entries[state.rosterId] : null;
        const lookup = reference?.constant ? rosterLookup(reference.content) : null;
        let links;
        const makeLink = () => s.aiLinked ? (links ??= makeLinkContext(ui.translationPool().filter(e => allowedBody(e) && types.allowed(e)))) : null;
        if (total && (aiMain || aiCompare || aiBack)) {
            const uniq = new Set([...need.values()].flatMap((m) => [...m.keys()]));
            const langsUsed = [...need.keys()].filter((l) => need.get(l).size);
            const link = aiMain || aiCompare ? makeLink() : null;
            const sizeOf = (mode) => {
                const chunks = aiMain || aiCompare ? buildAIChunks(need, link, mode, lookup, retrySizes) : [];
                return { chunks, n: chunks.length, chars: chunks.reduce((a, g) => a + AI_SYSTEM.length + buildAIPrompt(g, langsUsed, link, mode).prompt.length, 0) };
            };
            const first = sizeOf(cheap ? 'keywords' : undefined);
            const uses = [aiMain ? '번역' : null, aiCompare ? '교차 비교' : null, aiBack ? '역번역' : null].filter(Boolean).join(' + ');
            const what = `키워드 ${uniq.size}개 + 엔트리 제목` + (cheap ? ' (먼저 본문 없이)' : ({ keywords: ' (본문 X)', snippet: ` + 본문 ${snippetLabel()}`, full: ' + 월드인포 전문' })[s.aiContext]) +
                (link ? ' + 로어북 목록·연결' : '');
            const full = cheap ? sizeOf(undefined) : null;
            const msg = `${parallel || ui.profileName()}로 AI ${uses}을 해요.\n번역 단계: ${what}, 요청 ${first.n}번 · 약 ${first.chars.toLocaleString()}자` +
                (cheap ? `\n헷갈린 키워드만 본문(${s.aiContext === 'full' ? '전문' : snippetLabel()})을 붙여 한 번 더 물어봐요. 전부 본문과 보내면 약 ${full.chars.toLocaleString()}자예요.` : '') +
                (aiBack ? '\n역번역 단계: 번역 결과를 묶어서 추가 요청' : '');
            const mode = cheap ? 'keywords' : s.aiContext;
            const planned = first.chunks;
            if (plan) plan.previewChunks = planned;
            const retryPlan = full?.chunks || [];
            const fullCap = Math.max(1000, speed('aiChunkChars') - 2000);
            const cut = s.aiContext === 'full' && !s.splitFull ? targets.reduce((sum, e) => sum + Math.max(0, entryText(e).length - fullCap), 0) : 0;
            const matches = new Set(planned.flat().filter(g => g.roster).map(g => g.entry.uid)).size;
            const notice = (aiMain || aiCompare ? msg +
                (retrySizes ? '\n실패·미번역만 다시 요청해요. 이전 묶음의 절반 크기(최소 1개)로 나눠요. 전송 시 추가 비용이 발생할 수 있어요.' : '') +
                '\n요청당 출력 상한 ' + plan.tokens.toLocaleString() + '토큰 · 요청 제한(429) 시 같은 묶음 1회 재시도' +
                (parallel ? '\n선택한 각 연결에 키워드와 참고 자료가 전송될 수 있어요. 동시에 처리한 묶음끼리는 번역 표기가 다를 수 있어요.' : '') +
                (!retrySizes && speed('aiBatch') > 100 ? '\n100개 초과 설정 · 응답이 잘릴 수 있어요.' : '') +
                (s.aiSelfCheck ? '\n출력 전 자체 검수 포함' : '') +
                (typed ? '\n' + typeSummary + ' · AI 엔트리별 구분 적용' : '') +
                (lookup ? `\n명부 참고 #${reference.uid} · ${matches}개 엔트리에 일치하는 구절을 첨부해요. 주변 설명도 포함되니 전송 내용을 확인해 주세요.` : '') +
                '\n보조 키워드 번역을 꺼도 참고 자료로 보낼 수 있어요.' +
                (link ? '\n선택하지 않은 엔트리의 제목과 키워드도 포함될 수 있어요.' : '') +
                (cut ? '\n선택 범위에서 긴 전문의 뒷부분 최대 ' + cut + '자 생략. 고급 설정에서 분할 가능.' : '') +
                (cheap ? '\n미리보기 뒤쪽은 재시도 가능한 전체 후보입니다.' : '')
                : ui.profileName() + '에 역번역할 결과 단어를 보내요. 실제 단어는 번역 후 정해져요.') +
                (s.aiHint ? '\n세계관 메모 포함' : '') +
                (aiMain && (s.verifyCompare || (s.verifyBack && !aiBack)) ? '\n무료 검증에 Google도 사용합니다.' : '');
            const ok = await ui.confirmSend(notice + '\n진행할까요?', planned.length + retryPlan.length, i =>
                AI_SYSTEM + '\n\n' + buildAIPrompt(planned[i] || retryPlan[i - planned.length], langsUsed, link, planned[i] ? mode : undefined).prompt);
            if (!ok) return;
        }

        const origin = ui.origin(typed) + (parallel ? ' · ' + parallel : '') + (typed ? ' · ' + typeSummary : '');
        const job = ui.beginJob('translate');
        const book = state.book, cache = state.cache;
        const onIssue = startDetails(book);
        ui.refreshResponses();
        if (plan) {
            plan.onIssue = onIssue;
            plan.stage = aiCompare ? 'AI 교차 비교' : 'AI 번역';
        }
        const isCancelled = ui.isCancelled;
        const results = new Map();
        let other = null;
        try {
            if (!total) { /* only other names from the content this time */ }
            else if (cheap) {
                // Only valid uncertain candidates qualify for the opted-in context pass.
                const link = makeLink();
                await aiTranslateNeed(need, ui.phase('AI 번역 중 (본문 없이)', total), isCancelled, results, link, 'keywords', lookup, plan);
                const retry = new Map([...need.keys()].map((l) => [l, new Map()]));
                for (const [l, m] of need) {
                    for (const [t, e] of m) {
                        const got = results.get(`${l}\0${t}`);
                        if (results.has(`?\0${t}`) && got?.length) retry.get(l).set(t, e);
                    }
                }
                const nRetry = [...retry.values()].reduce((a, m) => a + m.size, 0);
                if (nRetry && !isCancelled()) {
                    const again = new Map();
                    await ui.gap('ai');
                    try {
                        plan.stage = '본문 재확인';
                        await aiTranslateNeed(retry, ui.phase('헷갈린 키워드만 본문과 다시', nRetry), isCancelled, again, link, undefined, lookup, plan);
                    } finally {
                        // Keep the warning if any retried language still relies on the first answer.
                        const unresolved = new Set();
                        for (const [l, m] of retry) for (const t of m.keys()) {
                            if (!again.get(`${l}\0${t}`)?.length) unresolved.add(t);
                        }
                        for (const m of retry.values()) for (const t of m.keys()) {
                            if (!unresolved.has(t)) results.delete(`?\0${t}`);
                        }
                        for (const [key, slot] of again.sources || []) {
                            if (again.get(key)?.length) (results.sources ??= new Map()).set(key, slot);
                        }
                        for (const [id, meta] of again.sent || []) results.sent.set(id, meta);
                        for (const [k, v] of again) if (k.startsWith('?\0') || (Array.isArray(v) && v.length)) results.set(k, v);
                    }
                }
            } else if (aiMain) await aiTranslateNeed(need, ui.phase('AI 번역 중', total), isCancelled, results, makeLink(), undefined, lookup, plan);
            else await freeTranslateNeed(provider, need, ui.phase('번역 중', total), isCancelled, results);

            const hasResult = [...results.values()].some(v => Array.isArray(v) && v.some(x => cleanResult(x)));
            if (total && hasResult && verifyCompare && !isCancelled()) {
                await ui.gap(aiMain ? 'free' : 'ai');
                other = new Map();
                if (aiMain) await freeTranslateNeed('google', need, ui.phase('비교용 Google 번역 중', total), isCancelled, other);
                else await aiTranslateNeed(need, ui.phase('비교용 AI 번역 중', total), isCancelled, other, makeLink(), undefined, lookup, plan);
                for (const [l, words] of need) for (const k of words.keys()) {
                    if (!other.get(l + '\0' + k)?.some(v => cleanResult(v))) job.failed = true;
                }
            }
        } catch (e) {
            if (!job.cancel) { job.failed = true; ui.reportError(e, '번역 중단'); }
        }

        if (action === 'all') missing.clear();
        const reasonFor = key => results.issues?.get(key)?.reason ||
            (results.has(key) ? '미번역' : job.cancel ? '사용자 중지 · 미전송' : '미전송');
        const replaced = new Set();
        for (const tuple of jobs) {
            const [uid, l, word] = tuple;
            const key = JSON.stringify(tuple);
            const id = l + '\0' + idFor({ uid }, word);
            if (results.get(id)?.some(x => cleanResult(x))) {
                missing.delete(key);
                replaced.add(uid);
            } else missing.set(key, [...tuple, results.issues?.get(id)?.size ?? missing.get(key)?.[3] ?? null, reasonFor(id)]);
        }
        state.missing = [...missing.values()];
        ui.showRetry();
        let completed = 0;
        const reasons = new Map();
        const countIssue = reason => reasons.set(reason, (reasons.get(reason) || 0) + 1);
        for (const [l, words] of need) for (const k of words.keys()) {
            const key = l + '\0' + k;
            if (results.get(key)?.some(x => cleanResult(x))) completed++;
            else countIssue(reasonFor(key));
            if (aiCompare && other && !other.get(key)?.length) countIssue('교차 비교 ' + (other.issues?.get(key)?.reason || '미전송'));
        }
        const detail = [...reasons].map(([reason, count]) => reason + ' ' + count).join(' · ');
        if (!job.cancel && completed < total) job.failed = true;
        const outcome = () => (!total ? '로컬 후보 수집 완료' : job.cancel ? '사용자 중지' : job.failed ? (completed ? '일부 완료 · 오류 또는 누락' : '번역 실패') : '번역 완료') + ' ' + completed + '/' + total + (detail ? ' · ' + detail : '');
        if (total && !completed && (job.failed || job.cancel)) {
            status.textContent = outcome() + ' · 기존 결과 유지';
            cache.translate ??= { time: Date.now(), rows: ui.plainRows() };
            cache.translate.missing = state.missing;
            cache.translate.status = (cache.translate.status || '').split(' · 최근 실패')[0] + ' · 최근 실패/중지 ' + outcome() + ' · ' + origin;
            job.saveFailed = !await writeCache(book, cache);
            if (job.saveFailed) status.textContent += ' · 결과 저장 실패';
            ui.endJob(job, status.textContent);
            return;
        }
        const previousRows = state.rows;
        const snippet = snippetConfig(s);
        state.rows = [];
        // translations that came out the same as a keyword the entry already has (甲乙 in Japanese = 甲乙 in Chinese)
        const sameAsKey = new Map(); // lang → Set(word)
        for (const e of targets) {
            const sent = (aiMain ? results : other)?.sent?.get(String(e.uid)) || { mode: 'none' };
            const row = { uid: String(e.uid), title: entryTitle(e), adds: {}, seen: { ...sent, chars: s.contentChars, snippet } };
            for (const f of fields) {
                const have = new Set(['key', 'keysecondary'].flatMap((x) => e[x] || []).map(norm));
                const seen = new Set((e[f] || []).map(norm));
                const adds = [];
                const push = (t, a) => {
                    if (seen.has(norm(t))) {
                        // the same word for another language: one chip, labeled with both (중국어 번체 · 일본어)
                        const prev = a.lang && !a.alias && adds.find((x) => norm(x.t) === norm(t) && !x.alias);
                        if (prev) { prev.langs ||= [prev.lang]; if (!prev.langs.includes(a.lang)) prev.langs.push(a.lang); }
                        else if (a.lang && !a.alias && have.has(norm(t))) { if (!sameAsKey.has(a.lang)) sameAsKey.set(a.lang, new Set()); sameAsKey.get(a.lang).add(t); }
                        return;
                    }
                    seen.add(norm(t)); adds.push({ t, ...a });
                };
                // A title supplies input, not an additional output language. Keep titles
                // already in a requested language because they skipped translation above.
                if (f === 'key' && !hasKeywords(e)) for (const t of sourcesOf(e, f)) {
                    const lang = langs.find(l => alreadyInLang(t, l));
                    if (lang && !isRegexKey(t)) push(t, { src: t, lang, alt: null });
                }
                for (const kw of sourcesOf(e, f)) {
                    const src = String(kw).trim();
                    for (const l of langs) {
                        for (const t0 of results.get(`${l}\0${idFor(e, src)}`) || []) {
                            const t = cleanResult(t0);
                            if (!t) continue;
                            const alt = other ? (other.get(`${l}\0${idFor(e, src)}`) || []).map(cleanResult).filter(Boolean) : null;
                            push(t, { src, lang: l, alt, unsure: results.has(`?\0${idFor(e, src)}`) || undefined });
                        }
                    }
                }
                if (f === 'key') {
                    for (const x of aliasesOf.get(String(e.uid)) || []) push(x.t, { src: '본문', lang: detectLang(x.t), alt: null, alias: x.kind });
                }
                if (adds.length) row.adds[f] = adds;
            }
            if (Object.values(row.adds).some(list => list.some(a => a.unsure))) row.checked = false;
            if (Object.keys(row.adds).length) state.rows.push(row);
        }
        if (separate) {
            for (const row of state.rows) {
                const local = new Map();
                for (const a of eachAdd([row])) for (const l of langs) {
                    local.set(l + '\0' + a.src, results.get(l + '\0' + idFor(row, a.src)));
                }
                markInconsistent([row], local, langs);
            }
        } else markInconsistent(state.rows, results, langs);

        // back-translation of every proposed keyword into its source keyword's language
        if (!job.failed && verifyBack && !isCancelled() && state.rows.length) {
            const back = new Map();
            const byLang = new Map();
            for (const a of eachAdd(state.rows)) {
                if (a.alias) continue; // found as written in the content, nothing to back-translate
                const bl = detectLang(a.src);
                if (!byLang.has(bl)) byLang.set(bl, new Set());
                byLang.get(bl).add(a.t);
            }
            const n = [...byLang.values()].reduce((x, set) => x + set.size, 0);
            const prog = ui.phase(aiBack ? 'AI 역번역 중' : '역번역 중', n);
            try {
                for (const [bl, set] of byLang) {
                    if (isCancelled()) break;
                    await ui.gap(aiBack ? 'ai' : 'free');
                    const part = new Map();
                    try {
                        if (aiBack) await aiTranslateList([...set], bl, prog, isCancelled, part, backProfile);
                        else await freeTranslate(freeProv, [...set], bl, prog, isCancelled, part);
                    } finally {
                        for (const [t, v] of part) back.set(`${bl}\0${t}`, cleanResult(Array.isArray(v) ? v[0] : v));
                    }
                }
            } catch (e) { if (!job.cancel) { job.failed = true; ui.reportError(e, '역번역 중단'); } }
            for (const a of eachAdd(state.rows)) {
                if (a.alias) continue;
                a.back = back.get(`${detectLang(a.src)}\0${a.t}`) ?? null;
                if (!a.back) job.failed = true;
            }
        }
        const hay = norm(chatMessages().join('\n'));
        const counts = new Map();
        for (const a of eachAdd(state.rows)) {
            if (!counts.has(a.t)) counts.set(a.t, hay ? countHits(hay, a.t) : null);
            a.hits = counts.get(a.t);
        }
        if (action !== 'all') {
            const merged = new Map(previousRows.map(row => [row.uid, row]));
            const incomplete = new Set(state.missing.map(item => item[0]));
            if (action === 'selected') for (const id of replaced) if (!incomplete.has(id)) merged.delete(id);
            for (const row of state.rows) {
                const old = merged.get(row.uid);
                if (old) {
                    if (row.checked !== false) row.checked = old.checked;
                    row.value = { ...old.value };
                    for (const [f, prior] of Object.entries(old.adds)) {
                        const existing = new Set(prior.map(a => norm(a.t)));
                        const extra = (row.adds[f] || []).filter(a => !existing.has(norm(a.t)));
                        row.adds[f] = [...prior, ...extra];
                        if (row.value[f] != null) row.value[f] = [row.value[f], ...extra.map(a => a.t)].filter(Boolean).join(', ');
                    }
                }
                merged.set(row.uid, row);
            }
            state.rows = [...merged.values()];
        }
        if (aiMain && parallel && results.sources) {
            // Compare only across different profiles. Homonyms may legitimately differ.
            const variants = new Map();
            for (const row of state.rows) for (const a of eachAdd([row])) {
                if (a.alias || !a.lang) continue;
                const key = a.lang + '\0' + idFor(row, a.src);
                const slot = results.sources.get(key);
                if (slot == null) continue;
                const group = a.lang + '\0' + norm(a.src);
                if (!variants.has(group)) variants.set(group, new Map());
                const byProfile = variants.get(group);
                const id = plan.ids[slot];
                if (!byProfile.has(id)) byProfile.set(id, new Set());
                byProfile.get(id).add(norm(a.t));
            }
            for (const a of eachAdd(state.rows)) {
                if (a.alias) continue;
                const byProfile = variants.get(a.lang + '\0' + norm(a.src));
                if (byProfile?.size > 1 && [...byProfile.values()].some(set => !set.has(norm(a.t)))) {
                    a.mismatch ||= '프로필마다 표기가 달라요. 동음이의어인지 확인하세요';
                }
            }
        }
        if (aiMain && separate) markVariants(state.rows);
        const warn = [...eachAdd(state.rows)].filter(isSuspicious).length;
        // say which languages came out the same as keywords the entries already have, so a language with no chips isn't a mystery
        const same = [...sameAsKey].map(([l, set]) => `${langLabel(l)} ${[...set].slice(0, 3).join('·')}${set.size > 3 ? ` 외 ${set.size - 3}개` : ''}`);
        const summary = `${outcome()} · 새 키워드가 생긴 엔트리 ${state.rows.length}개` +
            `${warn ? `, 확인이 필요한 키워드 ⚠️ ${warn}개` : ''}.${state.rows.length ? " 확인 후 '적용'을 눌러주세요." : ''}` +
            (same.length ? ` 이미 있는 키워드와 똑같이 번역된 건 뺐어요: ${same.join(', ')}.` : '');
        // save first, so a re-opened window (or another device) can load it as soon as the job is done
        if (state.rows.length || state.missing.length) cache.translate = { time: Date.now(), missing: state.missing, rows: ui.plainRows(), status: summary + ' · ' + origin };
        else delete cache.translate;
        job.saveFailed = !await writeCache(book, cache);
        ui.renderPreview();
        status.textContent = summary + (job.saveFailed ? ' · 결과 저장 실패' : '');
        ui.endJob(job, status.textContent);
    }

    return tab;
}
