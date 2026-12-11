// Fold at the bottom of the translate tab: other names from Wikidata, picked by the user.
import { langLabel } from '../constants.js';
import { el, entryTitle, isRegexKey, norm, sleep, titleKeyword } from '../core.js';
import { wdNames, wdSearch } from '../names.js';

export function buildWikidata(ui) {
    const { c, s, state } = ui;
    // button only; sends just the entry name to wikidata.org
    const wdBtn = el('div', { class: 'menu_button menu_button_icon', title: '엔트리 이름만 wikidata.org로 보내요. 본문은 안 보내요.' }, el('i', { class: 'fa-solid fa-book-atlas' }), el('span', { text: '위키데이터에서 찾기' }));
    const wdStopBtn = el('div', { class: 'menu_button', text: '중지', style: 'display:none' });
    const wdStatus = el('div', { class: 'wikt-status' });
    const wdList = el('div', { class: 'wikt-preview' });
    const wdApplyBtn = el('div', { class: 'menu_button menu_button_icon', style: 'display:none' }, el('i', { class: 'fa-solid fa-check' }), el('span', { text: '체크한 이름 키워드에 추가' }));
    ui.busyButtons.push(wdBtn, wdApplyBtn);
    ui.wdSection = el('details', { class: 'wikt-fold wikt-wd' },
        el('summary', {}, el('span', { class: 'wikt-foldtitle', text: '위키데이터에서 다른 이름 찾기' }),
            el('small', { class: 'wikt-foldsum', text: '자·호 등 · 실존 인물만 · 버튼 눌렀을 때만' })),
        el('div', { class: 'wikt-foldbody' },
            el('small', { class: 'wikt-note', text: '실존 인물·지명이면 위키데이터(무료 공개 데이터)에 있는 이름과 별칭(자·호 포함)을 엔트리마다 보여주고, 이 엔트리 키워드와 월드인포 본문에 있는지 같이 알려줘요. 체크한 것만 추가돼요.' }),
            el('small', { class: 'wikt-note', text: '엔트리 이름만 wikidata.org로 보내고 본문은 보내지 않아요. 창작 인물은 찾을 수 없어요. 1단계 범위와 2단계 언어(+한국어)를 따라요.' }),
            el('div', { class: 'wikt-row' }, wdBtn, wdStopBtn),
            wdStatus,
            wdList,
            el('div', { class: 'wikt-row' }, wdApplyBtn)));

    let wdCancel = false;
    let wdRows = [];
    let wdNamesById = {};
    wdStopBtn.addEventListener('click', () => { wdCancel = true; });
    ui.clearWD = () => {
        wdRows = [];
        wdNamesById = {};
        wdList.replaceChildren();
        wdStatus.textContent = '';
        wdApplyBtn.style.display = 'none';
    };
    const wdSearchName = (e) => titleKeyword(e).replace(/\s*[(（\[].*$/, '').trim() || (e.key || []).map((k) => String(k).trim()).find((k) => k && !isRegexKey(k)) || '';

    function renderWD() {
        wdList.replaceChildren();
        const shownLangs = new Set(['ko', ...s.langs]);
        const missing = [];
        let pickable = 0;
        for (const row of wdRows) {
            if (!row.cands.length) { missing.push(row.name); continue; }
            const e = state.data?.entries?.[row.uid];
            if (!e) continue;
            const item = el('div', { class: 'wikt-item' }, el('b', { text: row.title }));
            if (row.cands.length > 1) {
                item.append(el('small', { class: 'wikt-bad', text: `"${row.name}"(으)로 찾은 항목이 여러 개예요. 이 엔트리와 맞는 걸 골라 주세요.` }));
                for (const cnd of row.cands) {
                    const r = el('input', { type: 'radio', name: `wikt_wd_${row.uid}`, checked: row.pick === cnd.id });
                    r.addEventListener('change', () => { if (r.checked) { row.pick = cnd.id; renderWD(); } });
                    item.append(el('label', { class: 'wikt-diagrow' }, r, ' ', el('span', { text: cnd.label }),
                        el('small', { class: 'wikt-src', text: cnd.desc ? ` — ${cnd.desc}` : ' — (설명 없음)' })));
                }
                if (row.pick) item.append(el('div', { class: 'menu_button wikt-swap', text: '선택 취소', onclick: () => { row.pick = null; renderWD(); } }));
            }
            const cand = row.cands.find((x) => x.id === row.pick);
            row.items = [];
            if (cand) {
                if (row.cands.length === 1) item.append(el('small', { class: 'wikt-src', text: `${cand.label}${cand.desc ? ` — ${cand.desc}` : ''}` }));
                if (/^Q\d+$/.test(cand.id)) {
                    item.append(el('a', { href: `https://www.wikidata.org/wiki/${cand.id}`, target: '_blank', rel: 'noopener noreferrer', class: 'wikt-src', text: '위키데이터에서 보기' }));
                }
                const have = new Set([...(e.key || []), ...(e.keysecondary || [])].map(norm));
                const content = norm(e.content);
                const names = (wdNamesById[cand.id] || []).filter((x) => shownLangs.has(x.lang));
                if (!names.length) item.append(el('small', { class: 'wikt-src', text: '고른 언어로 적힌 이름이 없어요.' }));
                for (const x of names) {
                    const inKeys = have.has(norm(x.t));
                    const inContent = !!content && content.includes(norm(x.t));
                    const cb = el('input', { type: 'checkbox', checked: !inKeys && inContent, disabled: inKeys });
                    row.items.push({ ...x, cb, inKeys });
                    if (!inKeys) pickable++;
                    item.append(el('label', { class: 'wikt-diagrow' }, cb, ' ', el('b', { text: x.t }),
                        el('small', { class: 'wikt-tag', text: langLabel(x.lang) }),
                        el('small', { class: inKeys ? 'wikt-src' : inContent ? 'wikt-ok' : 'wikt-src',
                            text: inKeys ? ' 이미 키워드에 있어요' : inContent ? ' 월드인포 본문에 있어요' : ' 월드인포 본문에는 없어요' })));
                }
            }
            wdList.append(item);
        }
        if (missing.length) {
            wdList.append(el('small', { class: 'wikt-note', text: `위키데이터에 없는 엔트리 ${missing.length}개: ${missing.slice(0, 30).join(', ')}${missing.length > 30 ? ' …' : ''} (창작 인물이면 정상이에요)` }));
        }
        wdApplyBtn.style.display = pickable ? '' : 'none';
    }

    wdBtn.addEventListener('click', async () => {
        if (ui.blocked()) return;
        if (!state.data) await ui.loadBook();
        const targets = ui.translateTargets().map((e) => ({ e, name: wdSearchName(e) })).filter((x) => x.name);
        if (!targets.length) { toastr.info('찾을 엔트리가 없어요. (범위/선택을 확인해 주세요)'); return; }
        if (targets.length > 20) {
            const ok = await c.Popup.show.confirm('위키데이터에서 찾기', `엔트리 ${targets.length}개의 이름을 wikidata.org에서 찾아요. 본문은 보내지 않아요.\n하나씩 찾느라 시간이 좀 걸려요. 진행할까요?`);
            if (!ok) return;
        }
        ui.clearWD();
        wdCancel = false;
        ui.setBusy(true);
        wdStopBtn.style.display = '';
        try {
            for (let i = 0; i < targets.length; i++) {
                if (wdCancel || state.closed) break;
                const { e, name } = targets[i];
                wdStatus.textContent = `⏳ 위키데이터에서 찾는 중 ${i + 1}/${targets.length} — ${name}`;
                const cands = await wdSearch(name);
                wdRows.push({ uid: String(e.uid), title: entryTitle(e), name, cands, pick: cands.length === 1 ? cands[0].id : null, items: [] });
                await sleep(150);
            }
            const ids = [...new Set(wdRows.flatMap((r) => r.cands.map((x) => x.id)))];
            if (ids.length && !state.closed) {
                wdStatus.textContent = '⏳ 이름과 별칭을 가져오는 중…';
                wdNamesById = await wdNames(ids);
            }
            const found = wdRows.filter((r) => r.cands.length).length;
            const multi = wdRows.filter((r) => r.cands.length > 1).length;
            wdStatus.textContent = `${wdCancel ? '중지됨 — 지금까지: ' : ''}엔트리 ${wdRows.length}개 중 ${found}개를 찾았어요.` +
                (multi ? ` 그중 ${multi}개는 후보가 여러 개라 맞는 걸 골라 주세요.` : '') + (found ? ' 추가할 이름을 체크하고 아래 버튼을 눌러 주세요.' : '');
            renderWD();
        } catch (e) {
            wdStatus.textContent = '';
            if (wdRows.length) renderWD();
            ui.reportError(e, '위키데이터 조회 실패');
        } finally {
            wdStopBtn.style.display = 'none';
            ui.setBusy(false);
        }
    });

    wdApplyBtn.addEventListener('click', async () => {
        if (ui.blocked()) return;
        const ops = [];
        for (const row of wdRows) for (const x of row.items || []) {
            if (x.cb.checked && !x.inKeys) ops.push({ uid: row.uid, f: 'key', op: 'add', k: x.t, lang: x.lang });
        }
        await ui.applyChanges(ops, '체크한 이름이 없어요.', '저장 실패', (res) => {
            if (!ui.toastAdded(res)) return;
            wdRows = [];
            renderWD();
            ui.renderPickList();
            ui.refreshDiagBadge();
            wdStatus.textContent = '추가 완료! 잘못됐으면 "마지막 작업 되돌리기"를 눌러주세요.';
        });
    });
}
