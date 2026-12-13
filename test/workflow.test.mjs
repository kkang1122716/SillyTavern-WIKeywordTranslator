import assert from 'node:assert/strict';
import { applyOps, undoLast, regGet, rememberOriginals, writeCache, flushCache, writeCacheSoon } from '../src/store.js';
import { getSettings } from '../src/core.js';
import { chunkMessages } from '../src/diagnose.js';
import { aiTranslateNeed, buildAIChunks } from '../src/translate.js';

let book = { entries: { 1: { uid: 1, key: ['A', 'B'], keysecondary: [] } } };
let requests = 0, cancelled = false;
const ctx = {
    extensionSettings: {}, saveSettingsDebounced() {}, getRequestHeaders: () => ({}),
    loadWorldInfo: async () => book, saveWorldInfo: async (_, data) => { book = data; },
    Popup: { show: { confirm: async () => true } },
    generateRaw: async () => { requests++; setTimeout(() => cancelled = true, 1); return '{}'; },
};
globalThis.SillyTavern = { getContext: () => ctx };
globalThis.toastr = { success() {}, error() {}, warning() {} };
const s = getSettings();
const op = (op, k) => applyOps('demo', [{ uid: 1, f: 'key', op, k, lang: 'ja' }]);
const files = new Map();
globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') {
        const { name, data } = JSON.parse(options.body);
        files.set(name, Buffer.from(data, 'base64').toString());
        return new Response('{}');
    }
    const name = url.split('/').pop();
    return files.has(name) ? new Response(files.get(name)) : new Response('', { status: 404 });
};
await rememberOriginals('demo', book);
book.entries[1].key.pop();
await op('add', 'B');
await undoLast();
assert.deepEqual(book.entries[1].key, ['A','B']);
s.allowOriginalUndo = true;
book.entries[1].key.pop();
await op('add', 'B');
await undoLast();
assert.deepEqual(book.entries[1].key, ['A']);
s.allowOriginalUndo = false;
book.originalData = { entries: [{ uid: '1', keys: [...book.entries[1].key] }] };
await op('add', 'C');
assert.deepEqual(book.originalData.entries[0].keys, book.entries[1].key);
await op('remove', 'C');
assert.deepEqual(book.originalData.entries[0].keys, book.entries[1].key);
assert.equal(regGet('demo',1,'key').C, undefined);
await undoLast();
assert.equal(regGet('demo',1,'key').C, 'ja');
book.entries[1].key = ['C'];
await undoLast();
assert.deepEqual(book.entries[1].key, ['C']);
book.entries[1].key = [];
await op('add', 'D');
const previous = book;
book = null;
await undoLast();
assert.ok(JSON.parse(files.get('wikt-undo-v2.json')).log.length);
book = previous;
await undoLast();
assert.deepEqual(book.entries[1].key, []);
const text = 'a'.repeat(3000) + 'END';
assert.equal(chunkMessages([{id:1,name:'n',text}],1000).map(x=>x.slice(6)).join(''),text);
s.splitFull = true;
s.aiChunkChars = 3000;
const e = {uid:1,content:text};
const need = new Map([['ja',new Map(Array.from({length:12},(_,i)=>['item'+i,e]))]]);
assert.equal(buildAIChunks(need,null,'full').flat().map(x=>x.content).join(''),text);
s.aiBatch = 5;
s.aiDelay = 25;
await aiTranslateNeed(need,()=>{},()=>cancelled);
assert.equal(requests,1);
globalThis.fetch = async () => new Response('',{status:500});
assert.equal(await writeCache('demo',{diag:{}}),false);
let saves = 0;
globalThis.fetch = async () => { saves++; return new Response(''); };
writeCacheSoon('demo',{diag:{}});
writeCacheSoon('demo',{diag:{}});
assert.ok(await flushCache('demo'));
assert.equal(saves,1);

const { buildAIPrompt, markInconsistent, freeTranslateNeed } = await import('../src/translate.js');
s.aiContext = 'keywords';
const distinct = new Map([['ko', new Map([
    ['same\u00001', { uid: 1, comment: 'person' }],
    ['same\u00002', { uid: 2, comment: 'place' }],
])]]);
const {prompt} = buildAIPrompt(buildAIChunks(distinct)[0], ['ko']);
assert.ok(prompt.includes('1. same') && prompt.includes('2. same') && !prompt.includes('\0'));
ctx.generateRaw = async () => '{"1":{"ko":["인물"]},"2":{"ko":["장소"]}}';
const out = await aiTranslateNeed(distinct, () => {}, () => false);
assert.deepEqual(out.get('ko\0same\u00001'),['인물']);
assert.deepEqual(out.get('ko\0same\u00002'),['장소']);
globalThis.fetch = async (_, init) => {
    assert.equal(JSON.parse(init.body).text, 'same');
    return new Response('동일');
};
const shared = await freeTranslateNeed('google', distinct, () => {}, () => false);
assert.equal(shared.size, 2);
const proposals = [{adds:{key:[{src:'ab',lang:'ko'},{src:'abc',lang:'ko'}]}}];
markInconsistent(proposals, new Map([['ko\0ab',['가']],['ko\0abc',['나다']]]), ['ko']);
assert.ok(proposals[0].adds.key.every(a=>a.mismatch));
s.autoCache = false;
const {loadCache} = await import('../src/store.js');
globalThis.fetch = async () => { throw new Error('unexpected request'); };
assert.ok(await writeCache('session', {diag:{rows:[]}}));
assert.deepEqual(await loadCache('session'),{diag:{rows:[]}});
