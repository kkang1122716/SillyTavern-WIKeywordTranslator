import { analyzeEntry } from '../entry-types.js';
import { el, entryTitle, norm } from '../core.js';
import { ENTRY_RULE } from '../translate.js';

const labels = { person: '인물', faction: '세력·가문', place: '지역', world: '세계관', other: '미분류' };
const defaults = {
    person: '인명은 원문 표기와 한자를 우선하고, 근거가 있는 별칭만 제안해. 직책이나 설명은 덧붙이지 마.',
    faction: '가문·조직의 정식 명칭과 실제 쓰이는 약칭을 우선해. 구성원 이름은 추가하지 마.',
    place: '지명은 통용 표기를 우선하고 행정구역과 지형을 구분해. 주변 지명은 추가하지 마.',
    world: '설정 용어의 의미와 세계관 고유 표기를 유지해. 설명 문장을 키워드로 만들지 마.',
    other: '',
};

export const classify = entry => analyzeEntry(entry).type;

export function buildTypes(ui, usesAI) {
    const toggle = el('input', { type: 'checkbox' });
    const enabled = () => toggle.checked && usesAI();
    const choices = new Map();
    const rules = {};
    const counts = el('small', { class: 'wikt-note' });
    const search = el('input', { class: 'text_pole', type: 'search', placeholder: '엔트리 제목 검색' });
    const list = el('div', { class: 'wikt-picklist' });
    const settings = el('details', {}, el('summary', { text: '유형별 지침과 번역 여부' }));
    const statuses = { auto: '자동 분류', review: '확인 필요', unknown: '미분류', manual: '직접 지정' };
    const filter = el('select', { class: 'text_pole', 'aria-label': '분류 상태' },
        el('option', { value: '', text: '전체' }),
        Object.entries(statuses).map(([value, text]) => el('option', { value, text })));
    const review = el('details', {}, el('summary', { text: '자동 분류 확인·수정' }),
        el('div', { class: 'wikt-row' }, filter, search), list);
    const panel = el('div', {}, counts, settings, review,
        el('small', { class: 'wikt-note', text: '분류는 기기에서만 해요. 확인 필요는 직접 지정하기 전까지 미분류로 처리해요. 선택은 이 창에서만 유지돼요. AI 번역은 같은 단어도 따로 요청해 비용이 늘 수 있어요.' }));
    const box = el('div', {}, el('label', { class: 'wikt-check' }, toggle, '엔트리 종류별 번역'), panel);
    const cache = new WeakMap();
    function analysis(e) {
        if (!cache.has(e)) cache.set(e, analyzeEntry(e));
        return cache.get(e);
    }
    const statusOf = e => choices.has(String(e.uid)) ? 'manual' : analysis(e).status;
    const typeOf = e => choices.get(String(e.uid)) || analysis(e).type;
    function updateCounts(entries) {
        const n = { auto: 0, review: 0, unknown: 0, manual: 0 };
        for (const e of entries) n[statusOf(e)]++;
        counts.textContent = Object.entries(statuses).filter(([id]) => id !== 'manual' || n.manual)
            .map(([id, name]) => name + ' ' + n[id]).join(' · ');
        for (const opt of filter.options) {
            opt.textContent = opt.value ? statuses[opt.value] + ' ' + n[opt.value] : '전체 ' + entries.length;
        }
    }
    const excluded = type => type === 'skip' || !rules[type].include.checked;
    const allowed = e => !enabled() || !excluded(typeOf(e));
    const decorate = e => {
        if (!enabled()) return e;
        const type = typeOf(e);
        const rule = rules[type].text.value.trim();
        return { ...e, wiktKind: type, [ENTRY_RULE]: rule ? labels[type] + ' · ' + rule : '' };
    };
    function summarize(entries) {
        const n = {};
        let skip = 0;
        for (const e of entries) {
            const type = typeOf(e);
            if (excluded(type)) skip++;
            else n[type] = (n[type] || 0) + 1;
        }
        return [...Object.entries(n).map(([k, v]) => labels[k] + ' ' + v), '제외 ' + skip].join(' · ');
    }
    function renderList(entries) {
        list.replaceChildren();
        const q = norm(search.value);
        const filtered = entries.filter(e => (!filter.value || statusOf(e) === filter.value) && (!q || norm(entryTitle(e)).includes(q)));
        if (!filtered.length) list.append(el('small', { text: '해당하는 엔트리가 없어요.' }));
        let cursor = 0;
        const more = el('button', { type: 'button', class: 'menu_button', text: '더 보기', onclick: next });
        function next() {
            more.remove();
            for (const e of filtered.slice(cursor, cursor + 30)) {
                const id = String(e.uid);
                const info = analysis(e);
                const suggestion = info.candidates.map(t => labels[t]).join(' / ');
                const autoLabel = info.status === 'unknown' ? '미분류' : statuses[info.status] + ' · ' + suggestion;
                const note = el('small');
                const select = el('select', { class: 'text_pole wikt-inline-select', 'aria-label': '유형 #' + id },
                    el('option', { value: '', text: autoLabel }),
                    ...Object.entries(labels).map(([value, text]) => el('option', { value, text })),
                    el('option', { value: 'skip', text: '번역 제외' }));
                select.value = choices.get(id) || '';
                const explain = () => {
                    note.textContent = (choices.has(id) ? '직접 지정' : info.reason) + (allowed(e) ? '' : ' · 번역 제외');
                };
                explain();
                select.onchange = () => {
                    if (select.value) choices.set(id, select.value);
                    else choices.delete(id);
                    explain();
                    updateCounts(entries);
                    if (filter.value && statusOf(e) !== filter.value) renderList(entries);
                    ui.refreshSnippet();
                    ui.updateTypeSummary();
                };
                list.append(el('label', { class: 'wikt-row wikt-type-row' }, select,
                    el('span', {}, el('b', { text: entryTitle(e) }), note)));
            }
            cursor += 30;
            if (cursor < filtered.length) list.append(more);
        }
        next();
    }
    function refresh() {
        box.hidden = !usesAI();
        panel.hidden = !enabled();
        if (!enabled()) return;
        const entries = ui.translateTargets();
        updateCounts(entries);
        if (review.open) renderList(entries);
    }
    for (const [type, label] of Object.entries(labels)) {
        const include = el('input', { type: 'checkbox', checked: type !== 'world', onchange: () => ui.updateVisibility() });
        const text = el('textarea', { class: 'text_pole', rows: 2, value: defaults[type], placeholder: '비우면 기본 지침 사용', 'aria-label': label + ' 지침' });
        rules[type] = { include, text };
        settings.append(el('label', { class: 'wikt-check' }, include, label + ' 번역'), text);
    }
    toggle.onchange = () => ui.updateVisibility();
    filter.onchange = search.oninput = () => renderList(ui.translateTargets());
    review.ontoggle = refresh;
    ui.resetTypes = () => {
        toggle.checked = false;
        choices.clear();
        list.replaceChildren();
        search.value = filter.value = '';
        for (const [type, rule] of Object.entries(rules)) {
            rule.include.checked = type !== 'world';
            rule.text.value = defaults[type];
        }
        refresh();
    };
    return { box, refresh, enabled, allowed, decorate, summarize };
}
