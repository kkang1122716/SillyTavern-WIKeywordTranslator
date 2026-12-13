import { el, entryTitle } from '../core.js';

// Inspect the original body, independent of what the user chose to send to AI.
export const hasBody = entry => /[^\s\u200B\u2060]/u.test(entry.content ?? '');

export async function chooseEmptyEntries(c, entries) {
    const included = new Set();
    if (!entries.length) return included;
    const summary = el('summary');
    const all = el('input', { type: 'checkbox' });
    const list = el('div', { style: 'max-height:32vh;overflow:auto;overflow-wrap:anywhere' });
    const showCount = () => {
        summary.textContent = '항목별 선택 · ' + included.size + '/' + entries.length + '개 포함';
        all.checked = included.size === entries.length;
        all.indeterminate = !!included.size && !all.checked;
    };
    all.onchange = () => {
        included.clear();
        if (all.checked) for (const e of entries) included.add(String(e.uid));
        for (const input of list.querySelectorAll('input')) input.checked = all.checked;
        showCount();
    };
    let cursor = 0;
    const more = el('button', { type: 'button', class: 'menu_button', style: 'width:auto', onclick: next });
    function next() {
        more.remove();
        const end = Math.min(cursor + 40, entries.length);
        const rows = document.createDocumentFragment();
        while (cursor < end) {
            const e = entries[cursor++];
            const id = String(e.uid);
            const cb = el('input', { type: 'checkbox', checked: included.has(id) });
            cb.onchange = () => {
                if (cb.checked) included.add(id);
                else included.delete(id);
                showCount();
            };
            rows.append(el('label', { class: 'checkbox_label', style: 'display:flex;gap:6px;padding:4px' },
                cb, el('span', { text: '#' + id + ' · ' + entryTitle(e) })));
        }
        if (cursor < entries.length) {
            more.textContent = '더 보기 · 남은 항목 ' + (entries.length - cursor);
            rows.append(more);
        }
        list.append(rows);
    }
    const details = el('details', { open: entries.length <= 10 }, summary, list);
    details.ontoggle = () => { if (details.open && !cursor) next(); };
    if (details.open) next();
    showCount();
    const box = el('div', { class: 'wikt-empty-content' },
        el('strong', { text: '엔트리 ' + entries.length + '개에 본문이 없습니다. 키워드 번역에 포함할까요?' }),
        el('p', { text: '구분용일 수 있어요. 체크하지 않은 항목은 이번 번역과 AI 연결 참고 목록에서 제외해요. 월드인포는 바뀌지 않아요.' }),
        el('label', { class: 'checkbox_label' }, all, '본문 없는 항목 모두 포함'), details);
    const answer = await c.callGenericPopup(box, c.POPUP_TYPE.CONFIRM, '', {
        leftAlign: true, okButton: '선택대로 계속', cancelButton: '취소',
    });
    return answer === c.POPUP_RESULT.AFFIRMATIVE ? included : null;
}
