import { MAX_UNDO } from './constants.js';
import { ctx, detectLang, getSettings, norm, save } from './core.js';

// Only the active book stays in memory. Undo is global across books, read on demand.
let active;
let queue = Promise.resolve();
function serialize(action) {
    const task = queue.then(action);
    queue = task.catch(() => {});
    return task;
}

const undoFile = 'wikt-undo-v2.json';
const historyFile = book => 'wikt-history-' + hashName(book) + '.json';
async function readFile(name) {
    const res = await fetch('/user/files/' + name, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('기록 읽기 실패 HTTP ' + res.status);
    const data = await res.json();
    if (data?.version !== 2) throw new Error('기록 형식을 확인할 수 없어요.');
    return data;
}

async function writeFile(name, value) {
    const json = JSON.stringify(value);
    const res = await fetch('/api/files/upload', {
        method: 'POST', headers: ctx().getRequestHeaders(),
        body: JSON.stringify({ name, data: toBase64Utf8(json) }),
    });
    if (!res.ok) throw new Error('기록 저장 실패 HTTP ' + res.status);
    if (JSON.stringify(await readFile(name)) !== json) throw new Error('기록 저장 검증 실패');
}

const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
async function readHistory(book) {
    const file = await readFile(historyFile(book));
    if (!file) {
        if (getSettings().historyBooks.includes(book)) throw new Error('보호 기록 파일을 찾지 못했어요. 백업을 확인해 주세요.');
        return null;
    }
    if (file.book !== book || !isMap(file.originals) || !isMap(file.registry) ||
        !Object.values(file.originals).every(Array.isArray) || !Object.values(file.registry).every(isMap)) {
        throw new Error('로어북 보호 기록이 일치하지 않아요.');
    }
    return file;
}
async function readUndo() {
    const file = await readFile(undoFile);
    if (!file) return [];
    if (!Array.isArray(file.log)) throw new Error('되돌리기 기록 형식 오류');
    return file.log;
}
const writeUndo = log => writeFile(undoFile, { version: 2, log });
const writeHistory = file => writeFile(historyFile(file.book), file);
function register(book) {
    const books = getSettings().historyBooks;
    if (!books.includes(book)) { books.push(book); save(); }
}

// Read back every migrated file before retiring its old settings. Safe to retry after partial failure.
async function migrateHistory() {
    const s = getSettings();
    if (s.historyVersion === 2) return;
    await migrateFromBrowser();
    const books = new Set([...Object.keys(s.originals).map(k => k.slice(5)), ...Object.keys(s.addedReg)]);
    for (const book of books) {
        const file = await readHistory(book);
        const originals = s.originals['book:' + book] || {};
        const registry = Object.hasOwn(s.addedReg, book) ? s.addedReg[book] : {};
        if (!file) await writeHistory({ version: 2, book, originals, registry });
        else if (JSON.stringify(file.originals) !== JSON.stringify(originals) ||
            JSON.stringify(file.registry) !== JSON.stringify(registry)) {
            throw new Error('기존 보호 기록과 이전할 기록이 달라요. 양쪽을 유지했어요.');
        }
        register(book);
    }
    if (s.undoLog.length) {
        const existing = await readUndo();
        if (!existing.length) await writeUndo(s.undoLog.slice(0, MAX_UNDO));
        else if (JSON.stringify(existing) !== JSON.stringify(s.undoLog)) throw new Error('되돌리기 기록 충돌');
    }
    delete s.originals;
    delete s.addedReg;
    delete s.undoLog;
    s.historyVersion = 2;
    save();
}

async function prepare(book, data) {
    await migrateHistory();
    return ensureOriginals(book, data, await readHistory(book));
}

// Read independent resources together, but serialize history changes with apply/undo.
export function loadProtectedBook(book, load, valid) {
    return serialize(async () => {
        if (!valid()) return;
        const [data, file] = await Promise.all([load(), migrateHistory().then(() => readHistory(book))]);
        if (!valid()) return;
        if (!data?.entries) throw new Error('로어북을 불러오지 못했어요.');
        const record = await ensureOriginals(book, data, file);
        if (!valid()) return;
        active = record;
        return data;
    });
}

async function ensureOriginals(book, data, file) {
    const record = file || { version: 2, book, originals: {}, registry: {} };
    let changed = !file;
    for (const e of Object.values(data.entries)) {
        for (const f of ['key', 'keysecondary']) {
            const id = e.uid + ':' + f;
            if (Object.hasOwn(record.originals, id)) continue;
            record.originals[id] = (e[f] || []).map(norm);
            changed = true;
        }
    }
    if (changed) await writeHistory(record);
    register(book);
    return record;
}

export function rememberOriginals(book, data) {
    return serialize(async () => { active = await prepare(book, data); });
}
export const regGet = (book, uid, f) => active?.book === book ? active.registry[uid + ':' + f] ?? {} : {};

export const clearUndo = () => serialize(() => writeUndo([]));
export const clearRegistry = () => serialize(async () => {
    const log = await readUndo();
    for (const rec of log) delete rec.ownership;
    await writeUndo(log);
    for (const book of getSettings().historyBooks) {
        const record = await readHistory(book);
        if (!Object.keys(record.registry).length) continue;
        record.registry = {};
        await writeHistory(record);
        if (active?.book === book) active = record;
    }
});

// Stage verified history first. A rejected book save restores both previous records.
async function commitChanges(record, log, nextLog, data, update) {
    const next = { ...record, registry: structuredClone(record.registry) };
    update(next.registry);
    try {
        const writes = await Promise.allSettled([writeHistory(next), writeUndo(nextLog)]);
        const failure = writes.find(r => r.status === 'rejected');
        if (failure) throw failure.reason;
        if (data) await saveBook(record.book, data);
    } catch (error) {
        const rollback = await Promise.allSettled([writeHistory(record), writeUndo(log)]);
        if (rollback.some(r => r.status === 'rejected')) throw new Error('기록 저장과 복구 확인에 실패했어요. 다시 열어 확인해 주세요.');
        throw error;
    }
    if (active?.book === record.book) active = next;
}

/** words: {uid: {field: [w]}}; langOf(uid, field, word) → lang code when adding */
function regAdd(b, words, langOf) {
    for (const [uid, fields] of Object.entries(words || {})) {
        for (const [f, list] of Object.entries(fields)) {
            const m = (b[`${uid}:${f}`] ??= {});
            for (const w of list) m[w] = langOf(uid, f, w);
        }
    }
}
function regRemove(b, words) {
    if (!b) return;
    for (const [uid, fields] of Object.entries(words || {})) {
        for (const [f, list] of Object.entries(fields)) {
            const m = b[`${uid}:${f}`];
            if (!m) continue;
            for (const w of list) delete m[w];
            if (!Object.keys(m).length) delete b[`${uid}:${f}`];
        }
    }
}
/** One-time import of the old browser-only storage (1.0.0–1.0.4). */
export async function migrateFromBrowser() {
    const s = getSettings();
    if (s.migratedLF) return;
    try {
        const lf = SillyTavern.libs?.localforage ?? globalThis.localforage;
        if (lf) {
            const oldUndo = (await lf.getItem('wikt_undo_v1')) || [];
            const oldReg = (await lf.getItem('wikt_added_v1')) || {};
            for (const r of oldUndo.reverse()) {
                s.undoLog.unshift(r.kind === 'remove' ? { time: r.time, book: r.book, removed: r.removed } : { time: r.time, book: r.book, added: r.added });
            }
            s.undoLog.sort((a, b) => b.time - a.time).splice(MAX_UNDO);
            for (const [book, fields] of Object.entries(oldReg)) {
                const b = (s.addedReg[book] ??= {});
                for (const [k, list] of Object.entries(fields)) {
                    const m = (b[k] ??= {});
                    for (const w of list || []) m[w] ??= detectLang(w);
                }
            }
        }
    } catch { throw new Error('브라우저 기록 이전 실패. 다시 열어 주세요.'); }
    s.migratedLF = true;
    save();
}

// ---------- last results cache: one small JSON file per book in the user's ST files folder ----------
// (server-side so it survives reloads/devices; kept out of settings.json so settings stay small)
function hashName(str) {
    let h = 0x811c9dc5;
    for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
}
const cacheFile = (book) => `wikt-cache-${hashName(book)}.json`;
function toBase64Utf8(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}
const session = new Map();
export async function loadCache(book, server = false) {
    if (!server && !getSettings().autoCache) return session.get(book) || {};
    try {
        const res = await fetch(`/user/files/${cacheFile(book)}`, { cache: 'no-store' });
        if (res.status === 404) return {};
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        return data && data.book === book ? data : {};
    } catch (e) {
        if (server) throw e;
        toastr.warning('이전 결과를 불러오지 못했어요. ' + e.message);
        return {};
    }
}
/** Saves the book's last results, or deletes the file when there are none. */
const pending = new Map(), writing = new Map();
export function writeCache(book, cache, forceDelete = false) {
    clearTimeout(pending.get(book)?.timer);
    pending.delete(book);
    if (!forceDelete && !getSettings().autoCache) {
        session.set(book, cache);
        return Promise.resolve(true);
    }
    session.delete(book);
    const task = (writing.get(book) || Promise.resolve()).then(async () => {
        try {
            const remove = !cache.translate && !cache.diag;
            const name = cacheFile(book);
            const body = remove ? { path: 'user/files/' + name }
                : { name, data: toBase64Utf8(JSON.stringify({ ...cache, book })) };
            const res = await fetch('/api/files/' + (remove ? 'delete' : 'upload'), {
                method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body),
            });
            if (!res.ok && !(remove && res.status === 404)) throw new Error('HTTP ' + res.status);
            const books = getSettings().cacheBooks;
            if (!remove && !books.includes(book)) { books.push(book); save(); }
            if (remove && books.includes(book)) { books.splice(books.indexOf(book), 1); save(); }
            return true;
        } catch (e) {
            if (!forceDelete && !pending.has(book)) pending.set(book, { cache });
            toastr.warning('결과 저장 또는 삭제 실패 · 창을 닫기 전에 다시 시도해 주세요. ' + e.message, book);
            return false;
        }
    });
    writing.set(book, task);
    task.finally(() => { if (writing.get(book) === task) writing.delete(book); });
    return task;
}
export function writeCacheSoon(book, cache) {
    clearTimeout(pending.get(book)?.timer);
    pending.set(book, { cache, timer: setTimeout(() => writeCache(book, cache), 1200) });
}
export async function flushCache(book) {
    const p = pending.get(book);
    return await (p ? writeCache(book, p.cache) : writing.get(book)) ?? true;
}

export async function clearAllResults(books) {
    const s = getSettings();
    const names = new Set([...s.cacheBooks, ...books, ...session.keys(), ...pending.keys(), ...writing.keys()]);
    let failed = 0;
    for (const name of names) {
        clearTimeout(pending.get(name)?.timer);
        pending.delete(name);
        session.delete(name);
        await writing.get(name);
        pending.delete(name);
        try {
            const file = await loadCache(name, true);
            if (file.book === name && !await writeCache(name, {}, true)) failed++;
        } catch { failed++; }
    }
    return failed;
}

// ---------- background job (one at a time, keeps running after the popup closes) ----------
export let currentJob = null; // { book, kind, text, cancel, done, popupOpen }
export const jobRunning = () => !!currentJob && !currentJob.done;
export function startJob(book, kind) {
    currentJob = { book, kind, controller: new AbortController(), text: '', cancel: false, done: false, popupOpen: true };
    return currentJob;
}

// ---------- saving keyword changes ----------
function originalIndex(data) {
    const index = new Map();
    if (!Array.isArray(data.originalData?.entries)) return index;
    for (const entry of data.originalData.entries) {
        if (entry?.uid != null && !index.has(String(entry.uid))) index.set(String(entry.uid), entry);
    }
    return index;
}

function syncOriginal(index, uid, field, value) {
    const oKey = field === 'key' ? 'keys' : 'secondary_keys';
    const o = index.get(String(uid));
    if (o) o[oKey] = [...value];
}

async function saveBook(book, data) {
    const c = ctx();
    const result = await c.saveWorldInfo(book, data, true);
    if (result === false || result?.ok === false) throw new Error('로어북 저장 실패');
    try { await c.reloadWorldInfoEditor?.(book); }
    catch { toastr.warning('로어북은 저장했지만 편집창을 새로 열어야 해요.'); }
}

/**
 * Applies keyword additions/removals to a book in one go and records one undo step.
 * ops: [{uid, f, op:'add'|'remove', k, lang?}]. Never leaves an entry without primary keywords.
 */
export const applyOps = (book, ops) => serialize(() => apply(book, ops));
async function apply(book, ops) {
    const c = ctx();
    const [fresh, file] = await Promise.all([c.loadWorldInfo(book), migrateHistory().then(() => readHistory(book))]);
    const data = structuredClone(fresh); // fresh copy in case the editor changed it
    if (!data?.entries) throw new Error('로어북을 불러오지 못했어요.');
    const record = await ensureOriginals(book, data, file);
    const originalEntries = originalIndex(data);
    const rec = { time: Date.now(), book, added: {}, removed: {}, ownership: {}, empty: [] };
    const langs = new Map();
    let added = 0, removed = 0, kept = 0;
    const groups = new Map();
    for (const o of ops) {
        const key = `${o.uid}\0${o.f}`;
        if (!groups.has(key)) groups.set(key, { uid: o.uid, f: o.f, add: [], del: new Set() });
        const g = groups.get(key);
        if (o.op === 'add') { g.add.push(o.k); langs.set(`${o.uid}\0${o.f}\0${o.k}`, o.lang || detectLang(o.k)); } else g.del.add(o.k);
    }
    for (const { uid, f, add, del } of groups.values()) {
        const e = data.entries[uid];
        if (!e) continue;
        if (!Array.isArray(e[f])) e[f] = [];
        let next = e[f].filter((k) => !del.has(k));
        const seen = new Set(next.map(norm));
        const addNow = [];
        for (const k of add) { const n = norm(k); if (!n || seen.has(n)) continue; seen.add(n); addNow.push(k); }
        next = next.concat(addNow);
        if (f === 'key' && next.length === 0) { kept += del.size; continue; }
        const gone = e[f].filter((k) => del.has(k));
        if (!gone.length && !addNow.length) continue;
        if (f === 'key' && !e[f].length) rec.empty.push(String(uid));
        const mine = record.registry[uid + ':' + f] ?? {};
        for (const k of gone) if (Object.hasOwn(mine, k)) {
            (rec.ownership[uid] ??= []).push([f, k, mine[k]]);
        }
        e[f] = next;
        syncOriginal(originalEntries, uid, f, e[f]);
        if (gone.length) { (rec.removed[uid] ??= {})[f] = gone; removed += gone.length; }
        if (addNow.length) { (rec.added[uid] ??= {})[f] = addNow; added += addNow.length; }
    }
    if (added || removed) {
        const log = await readUndo();
        await commitChanges(record, log, [rec, ...log].slice(0, MAX_UNDO), data, registry => {
            regRemove(registry, rec.removed);
            regAdd(registry, rec.added, (uid, f, w) => langs.get(uid + '\0' + f + '\0' + w) || detectLang(w));
        });
    }
    return { data, added, removed, kept, entries: new Set([...Object.keys(rec.added), ...Object.keys(rec.removed)]).size };
}

/** Reverts the latest undo step (removes what it added, puts back what it removed). */
export const undoLast = () => serialize(undo);
async function undo() {
    const c = ctx();
    await migrateHistory();
    const log = await readUndo();
    const rec = log[0];
    if (!rec) { toastr.info('되돌릴 기록이 없어요.'); return null; }
    const count = (w) => Object.values(w || {}).reduce((a, x) => a + Object.values(x).reduce((b, y) => b + y.length, 0), 0);
    const nAdd = count(rec.added), nDel = count(rec.removed);
    const parts = [nAdd ? `추가한 키워드 ${nAdd}개 지우기` : null, nDel ? `삭제한 키워드 ${nDel}개 다시 넣기` : null].filter(Boolean).join(', ');
    const ok = await c.Popup.show.confirm('되돌리기', `[${rec.book}] ${new Date(rec.time).toLocaleString()} 작업을 되돌려요: ${parts}. (같은 단어를 직접 다시 넣었다면 구분이 어려워요.)`);
    if (!ok) return null;
    const data = structuredClone(await c.loadWorldInfo(rec.book));
    if (!data?.entries) { toastr.error(`로어북 "${rec.book}"을 찾지 못했어요. 기록을 유지했어요.`); return null; }
    const record = await prepare(rec.book, data);
    const originals = record.originals;
    const originalEntries = originalIndex(data);
    const restore = {}, langs = new Map();
    let skipped = 0, changed = 0;
    const allowOriginalUndo = getSettings().allowOriginalUndo;
    const uids = new Set([...Object.keys(rec.added || {}), ...Object.keys(rec.removed || {})]);
    for (const uid of uids) {
        const e = data.entries[uid];
        if (!e) { skipped++; continue; }
        const fields = new Set([...Object.keys(rec.added?.[uid] || {}), ...Object.keys(rec.removed?.[uid] || {})]);
        for (const f of fields) {
            if (!Array.isArray(e[f])) e[f] = [];
            const del = new Set(rec.added?.[uid]?.[f] || []);
            const locked = new Set(originals[uid + ':' + f]);
            const next = e[f].filter(k => {
                if (!del.has(k)) return true;
                if (!allowOriginalUndo && locked.has(norm(k))) { skipped++; return true; }
                return false;
            });
            const seen = new Set(next.map(norm));
            for (const k of rec.removed?.[uid]?.[f] || []) {
                if (seen.has(norm(k))) continue;
                next.push(k);
                seen.add(norm(k));
                const own = rec.ownership?.[uid]?.find(([field, word]) => field === f && word === k);
                if (own) {
                    ((restore[uid] ??= {})[f] ??= []).push(k);
                    langs.set(JSON.stringify([uid, f, k]), own[2]);
                }
            }
            if (f === 'key' && e[f].length && !next.length && !rec.empty?.includes(uid)) {
                skipped += e[f].length;
                continue;
            }
            if (JSON.stringify(next) === JSON.stringify(e[f])) continue;
            changed++;
            e[f] = next;
            syncOriginal(originalEntries, uid, f, next);
        }
    }
    if (skipped && !await c.Popup.show.confirm('보호 또는 변경된 항목', '원본·마지막 키워드 또는 사라진 엔트리 ' + skipped + '건은 건너뛰고 이 기록을 처리할까요? 취소하면 기록이 유지돼요.')) return null;
    await commitChanges(record, log, log.slice(1), changed ? data : null, registry => {
        regRemove(registry, rec.added);
        regAdd(registry, restore, (id, field, k) => langs.get(JSON.stringify([id, field, k])));
    });
    toastr.success('되돌리기 처리 · 변경 ' + changed + '개 칸 · 보호/건너뜀 ' + skipped + '건', rec.book);
    return { book: rec.book, data };
}
