import assert from 'node:assert/strict';
import { getSettings } from '../src/core.js';
import { rememberOriginals, regGet, applyOps, undoLast, clearRegistry, clearUndo } from '../src/store.js';

const docs = new Map();
const books = { a: { entries: { 1: { uid: 1, key: ['base', 'extra'] } } }, b: { entries: { 1: { uid: 1, key: ['base'] } } } };
let failBook = false, failUpload = true, writes = 0;
const context = {
    extensionSettings: {}, saveSettingsDebounced() {}, getRequestHeaders: () => ({}),
    Popup: { show: { confirm: async () => true } },
    loadWorldInfo: async name => books[name],
    saveWorldInfo: async (name, value) => { if (failBook) throw new Error('offline'); books[name] = value; },
};
globalThis.SillyTavern = { getContext: () => context };
globalThis.toastr = { success() {}, info() {} };
globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') {
        const { name, data } = JSON.parse(options.body);
        if (failUpload && name === 'wikt-undo-v2.json') return new Response('', {status: 500});
        docs.set(name, Buffer.from(data, 'base64').toString());
        writes++;
        return new Response('{}');
    }
    const name = url.split('/').pop();
    return docs.has(name) ? new Response(docs.get(name)) : new Response('', {status:404});
};
const s = getSettings();
s.originals = { 'book:a': { '1:key': ['base'] } };
s.addedReg = { a: { '1:key': { extra: 'en' } } };
s.undoLog = [{time: 1, book:'a', added:{1:{key:['extra']}}}];
await assert.rejects(rememberOriginals('a', books.a), /500/);
assert.equal(s.undoLog.length, 1);
assert.equal(s.addedReg.a['1:key'].extra,'en');
failUpload = false;
await rememberOriginals('a', books.a);
for (const key of ['originals','addedReg','undoLog']) assert.ok(!(key in getSettings()));
assert.equal(regGet('a',1,'key').extra,'en');
const prior = writes;
await rememberOriginals('a', books.a);
assert.equal(writes, prior);
await rememberOriginals('b', books.b);
await undoLast();
assert.deepEqual(books.a.entries[1].key,['base']);
assert.deepEqual(books.b.entries[1].key,['base']);
const add = k => applyOps('b', [{op:'add', uid:1, f:'key', k, lang:'en'}]);
const before = new Map(docs);
failBook = true;
await assert.rejects(add('pending'), /offline/);
assert.deepEqual(docs, before);
failBook = false;
await Promise.all(Array.from({length:17},(_,i)=>add('word'+i)));
const log = () => JSON.parse(docs.get('wikt-undo-v2.json')).log;
assert.equal(log().length, 15);
assert.equal(log()[0].added[1].key[0], 'word16');
await clearRegistry();
assert.deepEqual(regGet('b',1,'key'), {});
await clearUndo();
assert.equal(log().length, 0);
const name = [...docs.keys()].find(n=>JSON.parse(docs.get(n)).book === 'b');
docs.set(name, 'invalid');
await assert.rejects(rememberOriginals('b',books.b));
assert.equal(docs.get(name), 'invalid');

// A window closed during the read must not create a new protection file.
const { loadProtectedBook } = await import('../src/store.js');
let open = true;
const count = docs.size;
const stale = await loadProtectedBook('closed', async () => {
    open = false;
    return books.a;
}, () => open);
assert.equal(stale, undefined);
assert.equal(docs.size, count);
const loaded = await loadProtectedBook('fresh', async () => books.a, () => true);
assert.equal(loaded, books.a);
assert.equal(docs.size, count + 1);
