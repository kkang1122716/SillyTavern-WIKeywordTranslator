import assert from 'node:assert/strict';
import { rosterLookup, buildAIChunks, buildAIPrompt, aiTranslateNeed } from '../src/translate.js';

let sent;
const ctx = { extensionSettings: {}, generateRaw: async ({prompt}) => {
    sent = prompt;
    return '{"1":{"en":["sample"]}}';
} };
globalThis.SillyTavern = { getContext: () => ctx };
const ref = rosterLookup('가나다 unrelated, 가나 (match); 다라 second\n마바 third');
assert.equal(ref(['가나']), '가나 (match)');
assert.equal(ref(['가나\0id']), '가나 (match)');
assert.equal(ref(['가','/가나/','없음']), '');
assert.equal(ref(['가나','가나','다라','마바']), '가나 (match) / 다라 second');
assert.equal(rosterLookup('a.b exact')(['A.B']), 'a.b exact');
assert.equal(rosterLookup('axb')(['a.b']), '');
assert.equal(rosterLookup('가나 ' + 'x'.repeat(200))(['가나']).length,120);
const entry = {uid:0,key:['가나'],content:'hidden'};
const need = new Map([['en',new Map([['가나',entry]])]]);
const preview = lookup => buildAIPrompt(buildAIChunks(need,null,'keywords',lookup)[0],['en'],null,'keywords');
assert.ok(!preview(null).prompt.includes('(match)'));
const {prompt,order} = preview(ref);
assert.deepEqual(order,['가나']);
assert.ok(prompt.includes('가나 (match)'));
assert.doesNotMatch(prompt,/hidden|unrelated|second|third/);
await aiTranslateNeed(need,()=>{},()=>false,new Map(),null,'keywords',ref);
assert.equal(sent,prompt);
