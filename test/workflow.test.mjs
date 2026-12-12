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
rememberOriginals('demo', book);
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
await op('add', 'C');
await op('remove', 'C');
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
assert.ok(s.undoLog.length);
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
