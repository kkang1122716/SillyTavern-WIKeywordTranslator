// Only the latest translation in this page. Never put raw replies into the results cache.
import { el } from '../core.js';

let latest;
const MAX_CHARS = 512000;
const MAX_BATCHES = 50;

export function startDetails(book) {
    const session = latest = { book, batches: [], omitted: 0 };
    let remaining = MAX_CHARS;
    return ({ stage, index, size, problems, raw }) => {
        if (latest !== session) return;
        if (session.batches.length >= MAX_BATCHES || remaining <= 0) {
            session.omitted++;
            return;
        }
        const summary = stage + ' · 묶음 ' + index + ' · 키워드 ' + size + '개';
        const source = raw == null ? '응답 본문을 받지 못했어요.' : raw.trim() ? raw : '빈 응답';
        const text = problems + '\n\n[AI 응답]\n' + source;
        const clipped = text.length > remaining;
        session.batches.push({ summary, text: clipped ? text.slice(0, remaining) + '\n[표시 한도 초과 · 이후 생략]' : text });
        remaining -= text.length;
    };
}

export function responseDetails(ui) {
    const title = el('summary');
    const content = el('div');
    const box = el('details', { class: 'wikt-responses', hidden: true }, title, content);
    function render() {
        content.replaceChildren();
        if (!box.open || box.hidden || latest?.book !== ui.state.book) return;
        const select = el('select', { class: 'text_pole', 'aria-label': '오류가 난 묶음' },
            latest.batches.map((b, i) => el('option', { value: String(i), text: b.summary })));
        const pre = el('pre', { dir: 'auto' });
        const show = () => { pre.textContent = latest?.batches[select.selectedIndex]?.text || ''; };
        select.onchange = show;
        content.append(el('small', { text: '최근 작업의 오류만 이 페이지에 임시 보관해요. 새 번역이나 새로고침 시 사라져요. 공유 전 개인정보와 원문을 확인하세요.' }),
            select, pre, el('button', { type: 'button', class: 'menu_button wikt-swap', text: '응답 기록 지우기', onclick: () => ui.clearResponses() }));
        show();
    }
    box.ontoggle = render;
    ui.refreshResponses = () => {
        const count = latest?.book === ui.state.book ? latest.batches.length : 0;
        box.hidden = !count;
        if (!count) box.open = false;
        title.textContent = count ? 'AI 오류 상세 보기 · ' + count + '묶음' + (latest.omitted ? ' · 한도 초과 ' + latest.omitted + '묶음 생략' : '') : '';
        render();
    };
    ui.clearResponses = (all = false) => {
        if (all || latest?.book === ui.state.book) latest = null;
        ui.refreshResponses();
    };
    return box;
}
