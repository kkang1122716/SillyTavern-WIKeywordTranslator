// Diagnose tab: keywords that never match in chat (free and AI), forms learned from chat, cleanup by language.
import { AI_SYSTEM_DIAG, LANGS, langLabel } from '../constants.js';
import { cleanResult, countHits, el, entryTitle, isRegexKey, keyFields, looksLike, norm, rangeMessages, regexHit, save, scriptOf, waitForRequest, speed } from '../core.js';
import { buildDiagPrompt, chunkMessages } from '../diagnose.js';
import { regGet, writeCache } from '../store.js';
import { callAIJson } from '../translate.js';
import { checkSetting, langChecks, numField, selectSetting } from './controls.js';

export function buildDiagTab(ui) {
    const { c, s, state } = ui;

    const diagBookLabel = el('b', {});
    ui.diagBookLabel = diagBookLabel;
    const recentRow = numField(s, '최근 메시지 수', 'diagMsgs', 1, 100000, 10, '추천 100');
    const rangeRow = el('div', { class: 'wikt-row' },
        numField(s, '시작 #', 'diagFrom', 0, 10000000, 1), numField(s, '끝 #', 'diagTo', 0, 10000000, 1),
        el('small', { class: 'wikt-note', text: '메시지 위에 보이는 #번호 기준' }));
    const updateRangeUI = () => {
        recentRow.style.display = s.diagRange === 'recent' ? '' : 'none';
        rangeRow.style.display = s.diagRange === 'range' ? '' : 'none';
    };
    const diagRangeSel = selectSetting(s, 'diagRange', [['recent', '최근 N개 메시지'], ['range', '메시지 번호 지정'], ['all', '채팅 전체']], updateRangeUI);
    const diagHiddenCb = checkSetting(s, 'diagHidden');
    const diagScopeSel = selectSetting(s, 'diagScope', [['added', '이 확장이 추가한 키워드만 (추천)'], ['all', '모든 키워드 (직접 넣은 것 포함)']], () => refreshDiagBadge());
    const diagSecCb = checkSetting(s, 'diagSecondary', () => refreshDiagBadge());

    const diagStatus = el('div', { class: 'wikt-status' });
    ui.diagStatus = diagStatus;
    const diagList = el('div', { class: 'wikt-preview' });
    const quickBtn = el('div', { class: 'menu_button menu_button_icon', title: '키워드 글자가 채팅에 나왔는지만 세요. 토큰 0' }, el('i', { class: 'fa-solid fa-stethoscope' }), el('span', { text: '빠른 진단 (무료)' }));
    const aiDiagBtn = el('div', { class: 'menu_button menu_button_icon', title: 'AI가 채팅을 읽고 엔트리 언급을 찾아요. 실제 표기 학습 + 잘못된 키워드 찾기' }, el('i', { class: 'fa-solid fa-brain' }), el('span', { text: 'AI 정밀 진단' }));
    const diagStopBtn = el('div', { class: 'menu_button', text: '중지', style: 'display:none' });
    const diagApplyBtn = el('div', { class: 'menu_button menu_button_icon', style: 'display:none' }, el('i', { class: 'fa-solid fa-check' }), el('span', { text: '체크한 항목 적용' }));
    const diagUndoBtn = el('div', { class: 'menu_button menu_button_icon' }, el('i', { class: 'fa-solid fa-rotate-left' }), el('span', { text: '마지막 작업 되돌리기' }));
    const clearDiagBtn = el('div', { class: 'menu_button menu_button_icon', style: 'display:none', title: '저장된 진단 결과를 지워요. 로어북은 안 바뀌어요.' }, el('i', { class: 'fa-solid fa-eraser' }), el('span', { text: '결과 지우기' }));
    diagStopBtn.addEventListener('click', ui.onStop);
    diagUndoBtn.addEventListener('click', ui.onUndo);

    // language cleanup (before re-translating); 'chat' = forms learned from chat by the AI diagnosis
    const cleanLangBoxes = langChecks(s, 'cleanLangs', null, ['chat']);
    const cleanChatCb = el('input', { type: 'checkbox', value: 'chat', checked: s.cleanLangs.includes('chat') });
    cleanChatCb.addEventListener('change', () => {
        s.cleanLangs = s.cleanLangs.filter((x) => x !== 'chat').concat(cleanChatCb.checked ? ['chat'] : []); save();
    });
    const cleanScopeSel = selectSetting(s, 'cleanScope', [['added', '이 확장이 추가한 키워드만 (언어 기록으로 정확히)'], ['all', '모든 키워드 (글자 종류로 추정)']]);
    const cleanBtn = el('div', { class: 'menu_button menu_button_icon' }, el('i', { class: 'fa-solid fa-broom' }), el('span', { text: '지울 키워드 미리보기' }));
    ui.busyButtons.push(quickBtn, aiDiagBtn, diagApplyBtn, cleanBtn, diagUndoBtn, clearDiagBtn);
    ui.stopButtons.push(diagStopBtn);

    const tab = el('div', { class: 'wikt-tab', style: 'display:none' },
        el('div', { class: 'wikt-row' }, el('b', { text: '로어북' }), diagBookLabel, el('small', { class: 'wikt-note', text: '(로어북·엔트리 범위는 번역 탭에서 바꿔요)' })),
        el('h4', { text: '읽을 채팅 범위' }),
        el('div', { class: 'wikt-row' }, diagRangeSel, el('label', {}, diagHiddenCb, ' 숨긴 메시지도 포함')),
        recentRow,
        rangeRow,
        el('h4', { text: '점검할 키워드' }),
        el('div', { class: 'wikt-row' }, diagScopeSel, el('label', {}, diagSecCb, ' 보조 키워드도')),
        el('small', { class: 'wikt-note', text: '삭제는 직접 체크한 항목만 적용돼요. 빠른 진단: 같은 글자 종류(한자/한글/라틴/가나)의 다른 키워드는 걸렸는데 이 키워드만 안 걸렸으면 삭제 추천. 토큰 0.' }),
        el('small', { class: 'wikt-note', text: 'AI 정밀 진단: AI가 채팅을 읽고 엔트리가 어떻게 불렸는지 찾아요 → ① 실제로 쓰인 표기를 키워드로 추가(학습) ② 언급은 됐는데 안 걸린 같은 글자 종류의 키워드는 삭제 추천. 채팅 범위만큼 토큰이 들어요.' }),
        el('div', { class: 'wikt-row' }, quickBtn, aiDiagBtn, diagStopBtn, diagUndoBtn),
        diagStatus,
        diagList,
        el('div', { class: 'wikt-row' }, diagApplyBtn, clearDiagBtn),
        el('details', { class: 'wikt-clean' },
            el('summary', { text: '언어별 키워드 지우기 (다시 번역하기 전에)' }),
            el('div', { class: 'wikt-row' }, el('b', { text: '지울 언어' }),
                LANGS.map((l, i) => el('label', {}, cleanLangBoxes[i], ` ${l.label}`)),
                el('label', {}, cleanChatCb, ' 채팅에서 학습한 표기')),
            el('div', { class: 'wikt-row' }, el('b', { text: '대상' }), cleanScopeSel),
            el('small', { class: 'wikt-note', text: '"모든 키워드"는 글자 종류로 추정해서 간체/번체를 구분하지 못하고, 한자만 있는 일본어 키워드는 중국어로 잡혀요. 미리보기에서 꼭 확인하세요. 키워드가 하나도 안 남는 엔트리는 하나를 남겨둬요.' }),
            el('div', { class: 'wikt-row' }, cleanBtn)),
    );
    updateRangeUI();

    const clearDiag = () => {
        state.diag = null;
        diagList.replaceChildren();
        diagApplyBtn.style.display = 'none';
        clearDiagBtn.style.display = 'none';
        diagStatus.textContent = '';
    };
    ui.clearDiag = clearDiag;
    /** Saves a diagnose/cleanup result as this book's last diag result (or removes it when empty). */
    async function saveDiagResult(book, cache, d, summary, origin = ui.origin()) {
        if (d?.rows?.length) cache.diag = { time: Date.now(), rows: ui.plainDiag(d).rows, summary: summary + ' · ' + origin };
        else delete cache.diag;
        return writeCache(book, cache);
    }
    clearDiagBtn.addEventListener('click', async () => {
        if (ui.blocked()) return;
        if (!await ui.dropCache('diag')) return;
        clearDiag();
        diagStatus.textContent = '저장된 진단 결과를 지웠어요.';
    });

    /** Keywords of an entry that the diagnosis looks at: no regex, and only the extension's own when `addedOnly`. */
    function* keywordsToCheck(e, fields, addedOnly) {
        for (const f of fields) {
            const mine = regGet(state.book, e.uid, f);
            for (const k0 of e[f] || []) {
                const k = String(k0);
                if (!k.trim() || isRegexKey(k)) continue;
                if (addedOnly && !(Object.hasOwn(mine, k))) continue;
                yield { f, k, mine };
            }
        }
    }

    /** Free check: zero-hit keywords whose entry matched through another keyword in the same script. */
    function quickDiagnose() {
        const msgs = rangeMessages();
        if (!msgs.length) return null;
        const text = msgs.map((m) => m.text).join('\n');
        const hay = norm(text);
        const counts = new Map();
        const hits = k => {
            if (!counts.has(k)) counts.set(k, isRegexKey(k) ? regexHit(k, text) : countHits(hay, k));
            return counts.get(k);
        };
        const rows = [];
        let recommended = 0;
        for (const e of ui.targetEntries()) {
            const hitScripts = new Map(); // script → hits of primary keywords
            let entryHits = 0;
            for (const k of e.key || []) {
                const h = hits(k);
                entryHits += h;
                if (h && !isRegexKey(k)) hitScripts.set(scriptOf(k), (hitScripts.get(scriptOf(k)) || 0) + h);
            }
            const items = [];
            for (const { f, k, mine } of keywordsToCheck(e, keyFields(s.diagSecondary), s.diagScope === 'added')) {
                if (hits(k) > 0) continue;
                const sameScript = hitScripts.get(scriptOf(k)) || 0;
                if (sameScript) {
                    recommended++;
                    items.push({ op: 'remove', f, k, checked: true, mine: Object.hasOwn(mine, k), note: `같은 글자 종류의 다른 키워드는 ${sameScript}회 걸렸는데 이건 0회 → 삭제 추천` });
                } else if (!entryHits) {
                    items.push({ op: 'remove', f, k, checked: false, mine: Object.hasOwn(mine, k), note: '엔트리 자체가 아직 안 나옴 → 보류' });
                }
            }
            if (items.length) rows.push({ uid: String(e.uid), title: entryTitle(e), info: entryHits ? `이 엔트리는 범위 안에서 ${entryHits}회 걸렸어요` : '이 엔트리는 범위 안에서 안 걸렸어요', items });
        }
        return { rows, recommended, msgCount: msgs.length };
    }

    const setBadge = (n) => { ui.tabBtnD.textContent = n ? `진단 (${n})` : '진단'; };
    function refreshDiagBadge() { setBadge(0); }
    ui.refreshDiagBadge = refreshDiagBadge;

    ui.renderDiag = (d, summary) => {
        diagList.replaceChildren();
        diagApplyBtn.style.display = 'none';
        clearDiagBtn.style.display = 'none';
        state.diag = d;
        diagStatus.textContent = summary;
        if (!d?.rows?.length) return;
        const master = el('input', { type: 'checkbox' });
        master.addEventListener('change', () => {
            for (const r of d.rows) for (const it of r.items) { it.cb.checked = master.checked; it.picked = master.checked; }
            ui.persist('diag');
        });
        diagList.append(el('label', { class: 'wikt-master' }, master, ' 전체 체크/해제'));
        for (const r of d.rows) {
            const item = el('div', { class: 'wikt-item' }, el('b', { text: r.title }), r.info ? el('small', { class: 'wikt-src', text: r.info }) : null);
            for (const it of r.items) {
                // it.checked = recommendation (drives the color); it.picked = the user's current tick
                const cb = el('input', { type: 'checkbox', checked: it.picked ?? (it.op === 'add' && it.checked) });
                cb.addEventListener('change', () => { it.picked = cb.checked; ui.persist('diag'); });
                it.cb = cb;
                item.append(el('label', { class: 'wikt-diagrow' }, cb, ' ',
                    el('span', { class: it.op === 'add' ? 'wikt-op-add' : 'wikt-op-del', text: it.op === 'add' ? '+ 추가' : '− 삭제' }), ' ',
                    el('b', { text: it.k }),
                    it.f === 'keysecondary' ? el('small', { class: 'wikt-tag', text: '보조' }) : null,
                    it.mine ? el('small', { class: 'wikt-tag', text: '확장이 추가' }) : null,
                    el('small', { class: it.checked ? (it.op === 'add' ? 'wikt-ok' : 'wikt-bad') : 'wikt-src', text: ` ${it.note || ''}` })));
            }
            diagList.append(item);
        }
        diagApplyBtn.style.display = '';
        clearDiagBtn.style.display = '';
    };

    const rangeLabel = (msgs) => `${msgs.length}개 메시지 (#${msgs[0].id} ~ #${msgs[msgs.length - 1].id}${s.diagHidden ? ', 숨김 포함' : ''})`;
    const NO_MESSAGES = '선택한 범위에 메시지가 없어요. 채팅을 열었는지, 범위 설정을 확인해 주세요.';

    quickBtn.addEventListener('click', async () => {
        if (ui.blocked()) return;
        if (!state.data) await ui.loadBook();
        const d = quickDiagnose();
        if (!d) { ui.renderDiag(null, NO_MESSAGES); return; }
        const msgs = rangeMessages();
        const total = d.rows.reduce((a, r) => a + r.items.length, 0);
        const summary = d.rows.length
            ? `빠른 진단: ${rangeLabel(msgs)}에서 안 걸린 키워드 ${total}개 (삭제 추천 ${d.recommended}개)`
            : `${rangeLabel(msgs)}에서 정리할 키워드가 없어요.` + (s.diagScope === 'added' ? ' (대상: 이 확장이 추가한 키워드만 — 직접 넣은 키워드도 보려면 "모든 키워드")' : '');
        ui.renderDiag(d, summary);
        await saveDiagResult(state.book, state.cache, d, summary);
        setBadge(d.recommended);
    });

    aiDiagBtn.addEventListener('click', async () => {
        if (ui.blocked()) return;
        if (!state.data) await ui.loadBook();
        const msgs = rangeMessages();
        if (!msgs.length) { diagStatus.textContent = NO_MESSAGES; return; }
        const targets = ui.targetEntries();
        if (!targets.length) { toastr.info('점검할 엔트리가 없어요. (번역 탭의 범위/선택을 확인해 주세요)'); return; }

        const textChunks = chunkMessages(msgs, speed('diagChunkChars'));
        const per = speed('chatEntries');
        const entryChunks = [];
        for (let i = 0; i < targets.length; i += per) entryChunks.push(targets.slice(i, i + per));
        const nReq = textChunks.length * entryChunks.length;
        let chars = 0;
        for (const t of textChunks) for (const ec of entryChunks) chars += AI_SYSTEM_DIAG.length + buildDiagPrompt(ec, t).length;
        const ok = await ui.confirmSend(
            `${ui.profileName()}로 채팅 ${rangeLabel(msgs)} + 엔트리 ${targets.length}개의 제목·키워드를 보내요.\n요청 ${nReq}번 · 약 ${chars.toLocaleString()}자 · 발화자 이름과 입력한 세계관 메모도 포함됩니다. 진행할까요?`, nReq,
            i => AI_SYSTEM_DIAG + '\n\n' + buildDiagPrompt(entryChunks[i % entryChunks.length], textChunks[Math.floor(i / entryChunks.length)]));
        if (!ok) return;

        const origin = ui.origin() + ' · ' + rangeLabel(msgs);
        const job = ui.beginJob('diag');
        const book = state.book, cache = state.cache;
        const hay = norm(msgs.map((m) => m.text).join('\n'));
        const forms = new Map(); // uid → Map(form → hits)
        let dropped = 0, done = 0;
        const prog = ui.phase('AI가 채팅 읽는 중', nReq, diagStatus);
        const delay = speed('aiDelay');
        try {
            outer:
            for (const t of textChunks) {
                const chunkHay = norm(t);
                for (const ec of entryChunks) {
                    if (ui.isCancelled()) break outer;
                    if (done > 0) await waitForRequest(delay, ui.isCancelled);
                    if (ui.isCancelled()) break outer;
                    const json = await callAIJson(buildDiagPrompt(ec, t), Math.min(8000, 300 + ec.length * 60), AI_SYSTEM_DIAG);
                    ec.forEach((e, j) => {
                        const v = json[`E${j + 1}`];
                        for (const x of (Array.isArray(v) ? v : (v ? [v] : []))) {
                            const form = cleanResult(x);
                            if (!form || form.length > 40) continue;
                            // anti-hallucination: keep only strings that literally appear in this text
                            if (!chunkHay.includes(norm(form)) || !hay.includes(norm(form))) { dropped++; continue; }
                            const m = forms.get(String(e.uid)) ?? new Map();
                            m.set(form, countHits(hay, form));
                            forms.set(String(e.uid), m);
                        }
                    });
                    done++;
                    prog(1);
                }
            }
        } catch (e) {
            if (!job.cancel) { job.failed = true; ui.reportError(e, 'AI 진단 중단'); }
        }

        const result = 'AI 정밀 진단 ' + (job.cancel ? '사용자 중지' : job.failed ? (done ? '일부 완료 · 요청 오류' : '실패') : '완료') + ' ' + done + '/' + nReq;
        if (!done && (job.failed || job.cancel)) {
            diagStatus.textContent = result + ' · 기존 결과 유지';
            ui.endJob(job, diagStatus.textContent);
            return;
        }
        const rows = [];
        let nAdd = 0, nDel = 0;
        for (const e of targets) {
            const fm = forms.get(String(e.uid));
            if (!fm?.size) continue;
            const items = [];
            const keySet = new Set((e.key || []).map(norm));
            const formScripts = new Set([...fm.keys()].map(scriptOf));
            const formList = [...fm.entries()].sort((a, b) => b[1] - a[1]);
            // ① learn: forms the chat actually used that aren't keywords yet
            for (const [form, hits] of formList) {
                if (keySet.has(norm(form))) continue;
                items.push({ op: 'add', f: 'key', k: form, checked: true, lang: 'chat', note: `채팅에 ${hits}회 — 이 엔트리를 이렇게 불렀어요` });
                nAdd++;
            }
            // ② wrong keywords: entry was mentioned, but this same-script keyword never matched
            for (const { f, k, mine } of keywordsToCheck(e, keyFields(s.diagSecondary), s.diagScope === 'added')) {
                if (countHits(hay, k) > 0 || !formScripts.has(scriptOf(k))) continue;
                const example = formList.find(([x]) => scriptOf(x) === scriptOf(k))?.[0];
                items.push({ op: 'remove', f, k, checked: true, mine: Object.hasOwn(mine, k), lang: mine[k], note: `채팅에선 "${example}"(으)로 나왔는데 이 키워드는 0회 → 잘못 들어간 키워드일 수 있어요` });
                nDel++;
            }
            if (items.length) rows.push({ uid: String(e.uid), title: entryTitle(e), info: `채팅 속 표기: ${formList.map(([x, h]) => `${x}(${h})`).join(', ')}`, items });
        }
        const summary = `${result} · 언급된 엔트리 ${forms.size}개, 추가 후보 ${nAdd}개, 삭제 후보 ${nDel}개` +
            (dropped ? ` (채팅에 실제로 없는 AI 답변 ${dropped}개는 버렸어요)` : '') + (rows.length ? ". 확인 후 '적용'을 눌러주세요." : '.');
        if (rows.length || !(job.failed || job.cancel)) job.saveFailed = !await saveDiagResult(book, cache, { rows }, summary, origin);
        ui.renderDiag({ rows }, summary);
        if (job.saveFailed) diagStatus.textContent += ' · 결과 저장 실패';
        ui.endJob(job, diagStatus.textContent);
    });

    cleanBtn.addEventListener('click', async () => {
        if (ui.blocked()) return;
        if (!state.data) await ui.loadBook();
        const langs = s.cleanLangs;
        if (!langs.length) { toastr.warning('지울 언어를 하나 이상 골라주세요.'); return; }
        const realLangs = langs.filter((l) => l !== 'chat');
        const rows = [];
        let total = 0;
        for (const e of ui.targetEntries()) {
            const items = [];
            for (const { f, k, mine } of keywordsToCheck(e, keyFields(true), false)) {
                let lang = null;
                if (Object.hasOwn(mine, k)) {
                    if (langs.includes(mine[k])) lang = mine[k];
                } else if (s.cleanScope === 'all' && looksLike(k, realLangs)) {
                    lang = 'guess';
                }
                if (!lang) continue;
                items.push({ op: 'remove', f, k, checked: true, mine: Object.hasOwn(mine, k), lang, note: lang === 'guess' ? '글자 종류로 추정' : `${langLabel(lang)} (기록됨)` });
                total++;
            }
            if (items.length) rows.push({ uid: String(e.uid), title: entryTitle(e), info: `현재 키워드: ${(e.key || []).join(', ')}`, items });
        }
        const summary = rows.length
            ? `언어별 지우기: 지울 키워드 ${total}개 — 확인 후 '적용'을 누르면 삭제돼요. (되돌리기 가능)`
            : (s.cleanScope === 'added' ? '이 확장이 추가한 기록 중 해당 언어 키워드가 없어요. (1.0.4 이전에 넣은 키워드는 "모든 키워드"로 찾아요)' : '해당 언어로 보이는 키워드가 없어요.');
        ui.renderDiag({ rows }, summary);
        await saveDiagResult(state.book, state.cache, { rows }, summary);
    });

    diagApplyBtn.addEventListener('click', async () => {
        if (ui.blocked() || !state.diag?.rows?.length) return;
        const ops = [];
        for (const r of state.diag.rows) for (const it of r.items) if (it.cb?.checked) ops.push({ uid: r.uid, f: it.f, op: it.op, k: it.k, lang: it.lang });
        if (!ops.length) { toastr.info('체크한 항목이 없어요.'); return; }
        const nAdd = ops.filter((o) => o.op === 'add').length, nDel = ops.length - nAdd;
        const ok = await c.Popup.show.confirm('적용', `키워드 ${[nAdd ? `${nAdd}개 추가` : null, nDel ? `${nDel}개 삭제` : null].filter(Boolean).join(', ')}를 할까요? "마지막 작업 되돌리기"로 한 번에 되돌릴 수 있어요.`);
        if (!ok) return;
        await ui.applyChanges(ops, '', '적용 실패', (res) => {
            if (res.kept) toastr.warning(`키워드가 하나도 안 남게 되는 엔트리가 있어서 ${res.kept}개는 남겨뒀어요.`);
            if (res.added || res.removed) toastr.success(`추가 ${res.added}개, 삭제 ${res.removed}개 적용했어요.`, state.book);
            ui.renderPickList();
            clearDiag();
            ui.dropCache('diag');
            diagStatus.textContent = '적용 완료! 잘못됐으면 "마지막 작업 되돌리기"를 눌러주세요. (창을 닫거나 새로고침해도 돼요)';
            refreshDiagBadge();
        });
    });

    return tab;
}
