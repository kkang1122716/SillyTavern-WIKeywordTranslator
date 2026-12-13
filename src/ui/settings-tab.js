// Settings tab: AI connection, translation prompt, speed and batch sizes, the World Info button.
import { DEFAULT_RULES, MAX_UNDO, SPEED_DEFAULTS, SPEED_LIMITS } from '../constants.js';
import { el, save } from '../core.js';
import { getProfiles } from '../translate.js';
import { checkSetting, numField } from './controls.js';
import { clearRegistry, clearUndo, clearAllResults, flushCache } from '../store.js';
import { syncWIButton } from './wi-button.js';

export function buildSettingsTab(ui) {
    const { s } = ui;

    const profSel = el('select', { 'aria-label': 'AI 연결', class: 'text_pole' });
    const profNote = el('small', { class: 'wikt-note', text: '저장된 연결 프로필이 없어서 현재 연결만 쓸 수 있어요. (API 연결 화면의 Connection Profile에서 저장 가능)' });
    const count = el('select', { class: 'text_pole', 'aria-label': '동시 요청 수' },
        ['1개 · 순차 처리', '2개 · 병렬', '3개 · 병렬', '4개 · 고급', '5개 · 고급'].map((text, i) =>
            el('option', { value: i + 1, text })));
    count.value = s.aiParallel;
    const extra = el('div', { class: 'wikt-parallel' });
    const mixed = checkSetting(s, 'aiDistribute', () => ui.fillProfiles());
    const parallelOptions = el('div', {},
        el('label', { class: 'checkbox_label' }, mixed, '여러 연결 프로필로 분산'),
        extra,
        el('small', { class: 'wikt-note', text: '저장된 프로필이 필요해요. 분산을 끄면 위 프로필 하나로 동시에 요청해요. 2개부터 시작하세요. 한도와 채팅 속도에 영향을 줄 수 있어요.' }));
    count.onchange = () => {
        s.aiParallel = Number(count.value);
        save(); ui.fillProfiles(); ui.updateVisibility();
    };
    ui.fillProfiles = () => {
        const profiles = getProfiles();
        profSel.replaceChildren(
            el('option', { value: '', text: '현재 연결 (지금 채팅에 쓰는 API)' }),
            ...profiles.map((p) => el('option', { value: p.id, text: `프로필: ${p.name}` })));
        profSel.value = profiles.some((p) => p.id === s.aiProfile) ? s.aiProfile : '';
        profNote.style.display = profiles.length ? 'none' : '';
        parallelOptions.hidden = s.aiParallel <= 1;
        extra.replaceChildren();
        if (!s.aiDistribute) return;
        for (let i = 0; i < s.aiParallel - 1; i++) {
            const label = '추가 연결 ' + (i + 2);
            const sel = el('select', { class: 'text_pole', 'aria-label': label },
                el('option', { value: '', text: '프로필 선택' }),
                profiles.map(p => el('option', { value: p.id, text: p.name })));
            sel.value = profiles.some(p => p.id === s.aiExtras[i]) ? s.aiExtras[i] : '';
            sel.onchange = () => { s.aiExtras[i] = sel.value; save(); };
            extra.append(el('label', { class: 'wikt-row' }, label, sel));
        }
    };
    profSel.addEventListener('change', () => { s.aiProfile = profSel.value; save(); ui.updateVisibility(); });

    const rulesArea = el('textarea', { class: 'text_pole wikt-rules', rows: 6, value: s.aiRules || DEFAULT_RULES });
    rulesArea.addEventListener('input', () => { s.aiRules = rulesArea.value.trim() === DEFAULT_RULES ? '' : rulesArea.value; save(); });

    // speed and batch sizes: [key, label, step, extra help after the recommended value]
    const speedRows = [
        ['freeBatch', '무료 번역 · 키워드 수', 1, ''],
        ['freeDelay', '무료 번역 · 요청 간격 (ms)', 100, ' · 1000ms = 1초'],
        ['aiBatch', 'AI 번역 · 키워드 수', 1, ' · 최대 100개, 고급 설정에서 200개까지 허용'],
        ['aiDelay', 'AI · 요청 간격 (ms)', 100, ''],
        ['aiOutputTokens', 'AI 번역 · 출력 토큰 상한', 1, ' · 요청당 512~65536. AI 번역·교차 비교에 적용해요. 모델이 지원하는 범위 안에서 설정하세요.'],
        ['aiChunkChars', 'AI 번역 · 요청 글자 수 목표', 1000, ' · 긴 본문은 뒤가 잘려요. 고급 설정에서 나눠 보낼 수 있어요.'],
        ['diagChunkChars', 'AI 진단 · 채팅 글자 수', 500, ' · 범위가 길면 이 크기로 나눠서 보내요'],
        ['chatEntries', 'AI 진단 · 엔트리 수', 5, ''],
    ].map(([key, label, stepBy, help]) => Object.assign(numField(s, label, key, ...SPEED_LIMITS[key], stepBy, `추천 ${SPEED_DEFAULTS[key]}${help}`), { key }));
    const speedInputs = Object.fromEntries(speedRows.map((row) => [row.key, row.input]));
    function updateBatchLimit() {
        const field = speedInputs.aiBatch;
        field.max = s.largeBatch ? 200 : 100;
        if (s.aiBatch > Number(field.max)) {
            s.aiBatch = Number(field.max);
            field.value = s.aiBatch;
            save();
        }
    }
    updateBatchLimit();
    const restoreSpeed = () => {
        for (const [k, v] of Object.entries(SPEED_DEFAULTS)) { s[k] = v; speedInputs[k].value = v; }
        save();
        toastr.info('추천값으로 되돌렸어요.');
    };

    const auto = el('input', { type: 'checkbox', checked: s.autoCache });
    auto.addEventListener('change', async () => {
        const next = auto.checked;
        auto.checked = s.autoCache;
        if (ui.blocked() || !await flushCache(ui.state.book)) return;
        auto.checked = s.autoCache = next;
        save();
        await ui.loadBook();
    });
    function clearButton(title, detail, action) {
        return el('button', { type: 'button', class: 'menu_button', text: title, onclick: async () => {
            if (ui.blocked() || !await ui.c.Popup.show.confirm(title, detail + ' 로어북의 키워드는 유지돼요. 실행할까요?')) return;
            ui.setBusy(true);
            try { await action(); save(); }
            catch (e) { ui.reportError(e, '초기화 실패'); }
            finally { ui.setBusy(false); }
        } });
    }
    const tab = el('div', { class: 'wikt-tab wikt-settings', style: 'display:none' },
        el('h4', { text: 'AI 연결' }),
        el('div', { class: 'wikt-row' }, profSel),
        profNote,
        el('label', { class: 'wikt-row' }, '동시 요청 수', count),
        parallelOptions,
        el('small', { class: 'wikt-note', text: 'AI 키워드 번역과 AI 교차 비교에 적용해요. 요청 간격은 각 연결의 응답 후 대기 시간이에요.' }),
        el('h4', { text: '번역 범위' }),
        el('label', { class: 'checkbox_label' }, checkSetting(s, 'includeConstant', () => {
            if (!s.includeConstant) {
                for (const id of ui.state.picked) {
                    if (ui.state.data?.entries?.[id]?.constant) ui.state.picked.delete(id);
                }
            }
            ui.renderPickList();
            ui.updateVisibility();
        }), '번역에 파란불(항상 켜짐) 포함'),
        el('small', { class: 'wikt-note', text: '기본은 꺼짐이에요. 끄면 번역 대상과 AI 연결 참고 목록에서 파란불을 제외해요. 켜면 키워드가 없으면 제목을 번역해 선택한 언어로 추가해요. 상시 켜짐 상태는 유지돼요.' }),
        el('h4', { text: 'AI에 보내는 내용' }),
        el('small', { class: 'wikt-note', text: '키워드만 / 본문 일부 / 월드인포 전문 선택은 번역 탭에 있어요. 본문은 AI 연결로만 가고 구글/빙으로는 절대 안 가요.' }),
        el('details', {},
            el('summary', { text: '번역 프롬프트 보기/수정' }),
            rulesArea,
            el('div', { class: 'wikt-row' },
                el('button', { type: 'button', class: 'menu_button', text: '기본값 복원', onclick: () => { rulesArea.value = DEFAULT_RULES; s.aiRules = ''; save(); } }),
                el('small', { class: 'wikt-note', text: '선택한 언어별 지침, 켜 둔 자체 검수, 세계관 메모, JSON 형식과 키워드 목록은 자동으로 붙어요.' }))),
        el('div', { class: 'wikt-speed-head' },
            el('h4', { text: '속도 · 묶음' }),
            el('button', { type: 'button', class: 'menu_button', text: '속도 설정 추천값으로 복원', onclick: restoreSpeed })),
        el('div', { class: 'wikt-speed' }, speedRows),
        el('small', { class: 'wikt-note', text: '무료 번역은 실패하면 잠깐(3초 이상) 쉬고 한 번만 다시 시도해요. 그래도 안 되면 거기서 멈추고, 그때까지 된 것만 보여줘요.' }),
        el('details', {},
            el('summary', { text: '고급 설정' }),
            el('label', { class: 'checkbox_label' }, checkSetting(s, 'largeBatch', updateBatchLimit), 'AI 한 번에 최대 200개 허용'),
            el('small', { class: 'wikt-note', text: '기본 상한은 100개예요. 큰 묶음은 응답 누락이나 잘림이 늘 수 있어요. 끄면 100개를 넘는 설정값은 100으로 돌아가요.' }),
            el('label', { class: 'checkbox_label' }, checkSetting(s, 'allowOriginalUndo'), '되돌리기로 원본 키워드 삭제 허용 (권장하지 않음)'),
            el('small', { class: 'wikt-note', text: '첫 로딩 시 기록한 기본·보조 키워드를 보호해요. 직접 삭제는 가능해요. 업데이트 전 기록은 처음 확인한 현재 상태를 기준으로 삼아요.' }),
            el('label', { class: 'checkbox_label' }, checkSetting(s, 'splitFull'), '긴 전문을 나눠 전송 (AI 요청·비용 증가 가능)')),
        el('h4', { text: '저장 기록' }),
        el('label', { class: 'checkbox_label' }, auto, '마지막 결과 서버 자동 저장'),
        el('small', { class: 'wikt-note', text: '결과에 채팅 이름·호칭, 등장 횟수와 설정 요약이 포함돼요. 끄면 새 결과는 현재 페이지 메모리에만 남아요. 전환하면 목록을 다시 불러오며 기존 서버 파일은 따로 삭제해야 해요.' }),
        el('div', { class: 'wikt-row' },
            clearButton('전체 결과 삭제', '현재 로어북과 저장 기록에서 찾은 번역·진단 결과를 삭제해요. 복구할 수 없어요.', async () => {
                ui.clearResponses(true);
                const failed = await clearAllResults(ui.books);
                await ui.loadBook();
                if (failed) toastr.warning('확인 또는 삭제 실패 ' + failed + '건');
                else toastr.success('확인한 결과 파일을 정리했어요.');
            }),
            clearButton('되돌리기 기록 초기화', '앞으로 이전 작업을 되돌릴 수 없어요.', async () => { await clearUndo(); toastr.success('되돌리기 기록 삭제'); }),
            clearButton('추가 기록 초기화', '이전 키워드의 출처와 언어를 잊어요. 기존 삭제 추천도 다시 검토해 주세요.', async () => {
                await clearRegistry();
                ui.clearDiag(); ui.refreshDiagBadge();
                toastr.success('추가 기록 삭제');
            })),
        el('h4', { text: '기타' }),
        el('label', { class: 'checkbox_label' }, checkSetting(s, 'wiButton', syncWIButton), el('span', { text: '월드인포 편집창에 번역 버튼 표시' })),
        el('small', { class: 'wikt-note', text: `되돌리기 기록(최근 ${MAX_UNDO}개)과 "확장이 추가한 키워드" 기록은 실리태번 사용자 파일에 저장돼서, 새로고침·다른 기기에서도 유지돼요.` }),
    );
    return tab;
}
