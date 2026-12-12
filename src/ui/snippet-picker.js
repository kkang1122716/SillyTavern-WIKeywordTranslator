// "본문 일부" picker: shows one entry's text, marks the part the AI will read, and lets the user set it
// by typing a number, clicking or dragging in the text, or choosing sub-headings. The same setting is
// then used for every entry. Counts plain characters (a = 1, 간 = 1), no tokens.
import { clampInt, el, entryText, entryTitle, save } from '../core.js';
import { headingKey, headingsOf, snippetConfig, snippetLabel, snippetRanges } from '../snippet.js';

export function buildSnippetPicker(ui, after) {
    const { s } = ui;

    const byChars = el('input', { type: 'radio', name: 'wikt_snipby', value: 'chars', checked: s.snippetBy !== 'sections' });
    const bySecs = el('input', { type: 'radio', name: 'wikt_snipby', value: 'sections', checked: s.snippetBy === 'sections' });
    for (const r of [byChars, bySecs]) r.addEventListener('change', () => { if (r.checked) { s.snippetBy = r.value; save(); changed(); } });
    const bySeg = el('div', { class: 'wikt-seg', role: 'radiogroup', 'aria-label': '본문 고르는 방법' },
        el('label', {}, byChars, el('span', { text: '글자 수로' })),
        el('label', {}, bySecs, el('span', { text: '소제목으로' })));

    const startNum = el('input', { class: 'text_pole wikt-num', type: 'number', min: 0, max: 100000, step: 10, value: s.contentStart });
    const charsNum = el('input', { class: 'text_pole wikt-num', type: 'number', min: 10, max: 5000, step: 10, value: s.contentChars });
    startNum.addEventListener('input', () => { s.contentStart = clampInt(startNum.value, 0, 100000, 0); save(); changed(false); });
    charsNum.addEventListener('input', () => { s.contentChars = clampInt(charsNum.value, 10, 5000, 300); save(); changed(false); });
    for (const n of [startNum, charsNum]) n.addEventListener('change', () => { startNum.value = s.contentStart; charsNum.value = s.contentChars; });
    const fromTop = el('div', { class: 'menu_button wikt-swap', text: '처음부터', title: '시작 위치를 0으로' });
    fromTop.addEventListener('click', () => { s.contentStart = 0; save(); changed(); });
    const charsRow = el('div', { class: 'wikt-inline' }, '본문 ', startNum, '자째부터 ', charsNum, '자 ', fromTop);

    const secChips = el('div', { class: 'wikt-chips wikt-secchips' });
    const secNote = el('small', { class: 'wikt-note' });
    const secRow = el('div', {}, secChips, secNote);

    const sampleSel = el('select', { class: 'text_pole wikt-inline-select', title: '미리볼 엔트리' });
    sampleSel.addEventListener('change', () => { ui.state.snippetSample = sampleSel.value; renderPreview(); });
    const quote = el('div', { class: 'wikt-quote wikt-snipview' });
    const howTo = el('small', { class: 'wikt-note' });
    const stats = el('small', { class: 'wikt-note wikt-snipstats' });

    const box = el('div', { class: 'wikt-snippick' },
        bySeg, charsRow, secRow,
        el('div', { class: 'wikt-row' }, el('small', { text: '미리보기' }), sampleSel),
        quote, howTo, stats);

    let targets = [];
    const sample = () => targets.find((e) => String(e.uid) === sampleSel.value) || targets[0];

    function changed(full = true) {
        if (full) { startNum.value = s.contentStart; charsNum.value = s.contentChars; }
        renderPreview();
        after?.();
    }

    /** Character offset in the entry text of a point in the preview (null when outside it). */
    function offsetOf(node, off) {
        if (!node || !quote.contains(node)) return null;
        let span = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
        if (span === quote) {
            // the point sits between spans: take the start of the span after it
            const next = quote.childNodes[off];
            return next?.dataset ? Number(next.dataset.off) : Number(quote.dataset.len || 0);
        }
        while (span && span.parentElement !== quote) span = span.parentElement;
        if (!span?.dataset?.off) return null;
        return Number(span.dataset.off) + (node.nodeType === Node.TEXT_NODE ? off : 0);
    }
    quote.addEventListener('mouseup', () => {
        if (s.snippetBy === 'sections') return;
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const a = offsetOf(sel.anchorNode, sel.anchorOffset);
        const b = offsetOf(sel.focusNode, sel.focusOffset);
        if (a == null || b == null) return;
        if (a === b) {
            // a click: send up to here (from the current start)
            if (a <= s.contentStart) s.contentStart = a;
            else s.contentChars = clampInt(a - s.contentStart, 10, 5000, 300);
        } else {
            // a drag: send exactly the selected part
            s.contentStart = Math.min(a, b);
            s.contentChars = clampInt(Math.abs(a - b), 10, 5000, 300);
        }
        save();
        sel.removeAllRanges();
        changed();
    });

    function toggleSection(title) {
        const k = headingKey(title);
        const list = (s.snippetSections || []).filter((t) => headingKey(t) !== k);
        if (list.length === (s.snippetSections || []).length) list.push(String(title).replace(/[*_`]/g, '').replace(/[:：]\s*$/, '').trim());
        s.snippetSections = list;
        save();
        changed();
    }

    function renderPreview() {
        const secMode = s.snippetBy === 'sections';
        charsRow.style.display = secMode ? 'none' : '';
        secRow.style.display = secMode ? '' : 'none';
        const e = sample();
        const text = e ? entryText(e) : '';
        const cfg = snippetConfig(s);

        // sub-heading chips: headings of the previewed entry, plus chosen ones it doesn't have
        const chosen = new Set(cfg.sections);
        const seen = new Set();
        const chips = [];
        const addChip = (title) => {
            const k = headingKey(title);
            if (!k || seen.has(k)) return;
            seen.add(k);
            const on = chosen.has(k);
            chips.push(el('label', { class: 'wikt-chipsel' },
                el('input', { type: 'checkbox', checked: on, onchange: () => toggleSection(title) }),
                el('span', { text: String(title).replace(/[*_`]/g, '').replace(/[:：]\s*$/, '').trim() })));
        };
        for (const h of headingsOf(text)) addChip(h.title);
        for (const t of s.snippetSections || []) addChip(t);
        secChips.replaceChildren(...chips);
        secNote.textContent = chips.length
            ? `고른 소제목 부분을 엔트리마다 찾아서 보내요(위에 있는 # 이름 줄도 같이). 그 소제목이 없는 엔트리는 ${snippetLabel({ ...cfg, by: 'chars' })}를 보내요.`
            : '이 엔트리에는 "## 이름" 같은 소제목이 없어요. 다른 엔트리를 미리보기로 골라 보세요.';

        // preview: the parts to send are marked; every span knows its offset so clicks map to characters
        const { ranges } = snippetRanges(text, cfg);
        const cuts = new Set([0, text.length]);
        for (const [a, b] of ranges) { cuts.add(a); cuts.add(b); }
        const heads = secMode ? headingsOf(text) : [];
        for (const h of heads) { cuts.add(h.start); cuts.add(h.end); }
        const points = [...cuts].filter((x) => x >= 0 && x <= text.length).sort((x, y) => x - y);
        const nodes = [];
        for (let i = 0; i < points.length - 1; i++) {
            const a = points[i], b = points[i + 1];
            if (a === b) continue;
            const sent = ranges.some(([x, y]) => a >= x && b <= y);
            const head = heads.find((h) => h.start === a && h.end === b);
            const span = el(sent ? 'mark' : 'span', { 'data-off': a, text: text.slice(a, b) });
            if (head) {
                span.classList.add('wikt-snip-head');
                span.title = '눌러서 이 소제목 고르기/빼기';
                span.addEventListener('click', () => toggleSection(head.title));
            }
            nodes.push(span);
        }
        quote.dataset.len = String(text.length);
        quote.replaceChildren(...(nodes.length ? nodes : [el('span', { 'data-off': 0, text: e ? '(본문 없음)' : '(엔트리 없음)' })]));
        const sentChars = ranges.reduce((a, [x, y]) => a + (y - x), 0);
        howTo.textContent = secMode
            ? `색칠된 부분 ${sentChars.toLocaleString()}자를 보내요. 본문의 소제목 줄을 눌러도 고르거나 뺄 수 있어요.`
            : `색칠된 부분 ${sentChars.toLocaleString()}자를 보내요. 본문을 누르면 거기까지, 드래그하면 그 부분만 보내요.`;

        // what the same setting sends for all chosen entries
        let total = 0, whole = 0, fb = 0, withText = 0;
        for (const t of targets) {
            const tx = entryText(t);
            if (!tx) continue;
            withText++;
            const r = snippetRanges(tx, cfg);
            const n = r.ranges.reduce((a, [x, y]) => a + (y - x), 0);
            total += n;
            if (n >= tx.length) whole++;
            if (r.fallback) fb++;
        }
        stats.textContent = withText
            ? `같은 설정으로 엔트리 ${withText}개에 본문 합계 약 ${total.toLocaleString()}자(평균 ${Math.round(total / withText).toLocaleString()}자)를 보내요.` +
                (whole ? ` 본문 전체가 다 들어가는 엔트리 ${whole}개.` : '') +
                (secMode && fb ? ` 고른 소제목이 없는 엔트리 ${fb}개는 ${snippetLabel({ ...cfg, by: 'chars' })}를 보내요.` : '')
            : '';
    }

    /** Re-reads the chosen entries (after the book, scope or picks change). */
    function refresh() {
        targets = ui.state.data ? ui.translateTargets().filter((e) => entryText(e)) : [];
        const keep = ui.state.snippetSample;
        sampleSel.replaceChildren(...targets.slice(0, 500).map((e) => el('option', { value: String(e.uid), text: entryTitle(e).slice(0, 60) })));
        if (keep && targets.some((e) => String(e.uid) === keep)) sampleSel.value = keep;
        sampleSel.style.display = targets.length > 1 ? '' : 'none';
        renderPreview();
    }

    return { box, refresh };
}
