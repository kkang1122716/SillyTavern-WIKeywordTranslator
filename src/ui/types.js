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

// Inspect labels only. Ordinary mentions in prose are not type declarations.
const patterns = [
    ['world', /^(세계관|세계 설정|필수 설정|기본 설정|worldbuilding|world info|world setting|lore)/i],
    ['faction', /^(세력|가문|문파|조직|길드|가족|faction|family|clan|guild|organization)/i],
    ['place', /^(지역|장소|지명|도시|국가|region|place|location|city|country)/i],
    ['person', /^(인물 프로필|인물|캐릭터|등장인물|프로필|npc|li|character|profile|person)/i],
];
export function classify(entry) {
    for (const raw of [entry.comment, String(entry.content || '').slice(0, 250).trim().split('\n')[0]]) {
        const head = String(raw || '').replace(/^[^\p{L}\p{N}]+/u, '');
        for (const [type, pattern] of patterns) {
            const prefix = head.match(pattern)?.[0];
            if (prefix && !/^[\p{L}\p{N}]/u.test(head.slice(prefix.length))) return type;
        }
    }
    return 'other';
}

export function buildTypes(ui, usesAI) {
    const toggle = el('input', { type: 'checkbox' });
    const enabled = () => toggle.checked && usesAI();
    const choices = new Map();
    const rules = {};
    const counts = el('small', { class: 'wikt-note' });
    const search = el('input', { class: 'text_pole', type: 'search', placeholder: '엔트리 제목 검색' });
    const list = el('div', { class: 'wikt-picklist' });
    const settings = el('details', {}, el('summary', { text: '유형별 지침과 번역 여부' }));
    const review = el('details', {}, el('summary', { text: '자동 분류 확인·수정' }), search, list);
    const panel = el('div', {}, counts, settings, review,
        el('small', { class: 'wikt-note', text: '제목과 본문 첫 줄의 분류 표시를 기기에서 확인해요. AI는 같은 단어도 엔트리별로 번역하므로 비용이 늘 수 있어요. 유형과 지침은 이 창의 현재 로어북에만 적용돼요.' }));
    const box = el('div', {}, el('label', { class: 'wikt-check' }, toggle, '엔트리 종류별 번역'), panel);
    const typeOf = e => choices.get(String(e.uid)) || classify(e);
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
        const filtered = entries.filter(e => norm(entryTitle(e)).includes(q));
        let cursor = 0;
        const more = el('button', { type: 'button', class: 'menu_button', text: '더 보기', onclick: next });
        function next() {
            more.remove();
            for (const e of filtered.slice(cursor, cursor + 30)) {
                const id = String(e.uid);
                const select = el('select', { class: 'text_pole wikt-inline-select', 'aria-label': '유형 #' + id },
                    el('option', { value: '', text: '자동 · ' + labels[classify(e)] }),
                    ...Object.entries(labels).map(([value, text]) => el('option', { value, text })),
                    el('option', { value: 'skip', text: '번역 제외' }));
                select.value = choices.get(id) || '';
                select.onchange = () => {
                    if (select.value) choices.set(id, select.value);
                    else choices.delete(id);
                    counts.textContent = summarize(entries);
                    ui.refreshSnippet();
                    ui.updateTypeSummary();
                };
                list.append(el('label', { class: 'wikt-row' }, select, entryTitle(e)));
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
        counts.textContent = summarize(entries);
        if (review.open) renderList(entries);
    }
    for (const [type, label] of Object.entries(labels)) {
        const include = el('input', { type: 'checkbox', checked: type !== 'world', onchange: () => ui.updateVisibility() });
        const text = el('textarea', { class: 'text_pole', rows: 2, value: defaults[type], placeholder: '비우면 기본 지침 사용', 'aria-label': label + ' 지침' });
        rules[type] = { include, text };
        settings.append(el('label', { class: 'wikt-check' }, include, label + ' 번역'), text);
    }
    toggle.onchange = () => ui.updateVisibility();
    search.oninput = refresh;
    review.ontoggle = refresh;
    ui.resetTypes = () => {
        toggle.checked = false;
        choices.clear();
        list.replaceChildren();
        search.value = '';
        for (const [type, rule] of Object.entries(rules)) {
            rule.include.checked = type !== 'world';
            rule.text.value = defaults[type];
        }
        refresh();
    };
    return { box, refresh, enabled, allowed, decorate, summarize };
}
