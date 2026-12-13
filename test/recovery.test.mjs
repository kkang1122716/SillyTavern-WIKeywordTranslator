import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getSettings, speed } from '../src/core.js';
import { aiTranslateNeed, buildAIChunks, buildAIPrompt, markVariants, isSuspicious } from '../src/translate.js';

const ctx = { extensionSettings: {} };
globalThis.SillyTavern = {getContext: () => ctx};
const s = getSettings();
Object.assign(s, { aiDelay:0, aiBatch:5 });
const words = n => new Map(Array.from({length:n}, (_,i) => ['k'+i,{uid:i}]));
const need = n => new Map([['ko',words(n)]]);
const translate = (n,out) => aiTranslateNeed(need(n),()=>{},()=>false,out);

test('output limit, compact Korean and legacy rows, uncertainty', async () => {
    assert.equal(speed('aiOutputTokens'),8192);
    s.aiOutputTokens=3500;
    ctx.generateRaw=async ({prompt,responseLength})=>{
        assert.equal(responseLength,3500);
        assert.ok(!prompt.includes('zh-CN'));
        return '{"1":["가"],"2":{"ko":["나"]},"unsure":[1]}';
    };
    const out=await translate(2);
    assert.deepEqual(out.get('ko\0k0'),['가']);
    assert.deepEqual(out.get('ko\0k1'),['나']);
    assert.equal(out.get('?\0k0'),true);
    assert.equal(out.issues.size,0);
});

test('bad batches never retry themselves or prevent later valid results',async()=>{
    const replies=['{"1":["x"]','{bad}','', '{"1":{"en":["test"]},"2":[],"3":[{}],"5":["끝"]}'];
    let calls=0;
    ctx.generateRaw=async()=>replies[calls++];
    const out=await translate(20);
    assert.equal(calls,4);
    assert.equal(out.issues.size,19);
    assert.deepEqual([0,5,10,15,16,17,18].map(i=>out.issues.get('ko\0k'+i).reason),
        ['응답 잘림 의심','JSON 오류','빈 응답','언어 키 누락','미번역','형식 오류','번호 누락']);
    assert.equal(out.issues.get('ko\0k0').size,5);
    assert.deepEqual(out.get('ko\0k19'),['끝']);
});

test('retry preview and execution agree on languages, previous size and final singleton',async()=>{
    const pending=need(5);
    pending.set('en',words(1));
    const sizes=new Map([...pending.get('ko').keys()].map(k=>['ko\0'+k,4]));
    sizes.set('en\0k0',1);
    const chunks=buildAIChunks(pending,null,'keywords',null,sizes);
    assert.deepEqual(chunks.map(c=>c.langs),[['ko','en'],['ko'],['ko']]);
    const preview=chunks.map(c=>buildAIPrompt(c,['ko','en']).prompt);
    assert.match(preview[0],/"ko":\["..."\],"en":\["..."\]/);
    assert.ok(!preview[1].includes('"en"'));
    const calls=[];
    ctx.generateRaw=async({prompt})=>{
        calls.push(prompt);
        return calls.length===1?'{"1":{"ko":["가"],"en":["a"]}}':'{"1":["나"],"2":["다"]}';
    };
    const out=await aiTranslateNeed(pending,()=>{},()=>false,new Map(),null,undefined,null,
        {ids:[''],limit:1,pauseUntil:0,previewChunks:chunks});
    assert.deepEqual(calls,preview);
    assert.equal(out.issues.size,0);
    assert.equal(out.size,6);
});

test('transient request error skips one chunk, authorization stops the rest',async()=>{
    let calls=0;
    ctx.generateRaw=async()=>{
        if (++calls===1) throw Error('temporary');
        if (calls===2) return '{"1":["값"]}';
        throw Error('request',{cause:{status:401}});
    };
    const out=new Map();
    await assert.rejects(translate(20,out),/request/);
    assert.equal(calls,3);
    assert.ok(out.has('ko\0k5'));
    assert.equal(out.issues.get('ko\0k10').reason,'인증 실패 (401)');
    assert.ok(!out.issues.has('ko\0k15'));
});

test('different readings are marked only across entries of the same target language',()=>{
    const rows=['가','나','a'].map((t,i)=>({uid:i,adds:{key:[{src:'sample',lang:i===2?'en':'ko',t}]}}));
    markVariants(rows);
    assert.equal(rows[0].adds.key[0].variant,'나');
    assert.ok(isSuspicious(rows[1].adds.key[0]));
    assert.ok(!isSuspicious(rows[2].adds.key[0]));
});

test('large previews reuse settings and send only the selected context', () => {
    let reads = 0;
    globalThis.SillyTavern.getContext = () => { reads++; return ctx; };
    const data = need(500);
    for (const e of data.get('ko').values()) e.content = 'abcdefghijPRIVATE';
    s.contentChars = 10;
    const chunks = buildAIChunks(data, null, 'snippet');
    assert.ok(reads < 10);
    const preview = buildAIPrompt(chunks[0], ['ko'], null, 'snippet').prompt;
    assert.ok(preview.includes('abcdefghij') && !preview.includes('PRIVATE'));
    const keys = buildAIChunks(data, null, 'keywords');
    assert.ok(!buildAIPrompt(keys[0], ['ko'], null, 'keywords').prompt.includes('abcdefghij'));
});

test('numbering rules preserve repeated translations and missing IDs across entries', () => {
    const groups = [{ entry: { uid: 1 }, texts: ['a', 'b'] }, { entry: { uid: 2 }, texts: ['c'] }];
    for (const langs of [['ko'], ['ko', 'en']]) {
        const { prompt, order } = buildAIPrompt(groups, langs);
        assert.deepEqual(order, ['a', 'b', 'c']);
        assert.match(prompt, /exactly 3 numbered top-level keys/);
        assert.match(prompt, /Never skip, merge or renumber/);
        assert.match(prompt, /using \[\] for the missing translation/);
    }
});

test('report only problem batches without interpreting wrapped or partial answers', async () => {
    const replies = ['{"translations":{"1":["private"]}}', '{"1":["cut"]', '{"1":["ok"]}'];
    const details = [];
    const plan = { ids:[''], limit:1, pauseUntil:0, stage:'AI 번역', onIssue: d => details.push(d) };
    let calls = 0;
    ctx.generateRaw = async () => replies[calls++];
    const out = await aiTranslateNeed(need(11), () => {}, () => false, new Map(), null, 'keywords', null, plan);
    assert.equal(calls, 3);
    assert.deepEqual(details.map(d => d.index), [1, 2]);
    assert.deepEqual(details.map(d => d.raw), replies.slice(0, 2));
    assert.match(details[0].problems, /1\. k0 · ko · 번호 누락/);
    assert.equal(details[1].problems, '응답 잘림 의심');
    assert.deepEqual(out.get('ko\0k0'), []);
    assert.deepEqual(out.get('ko\0k10'), ['ok']);
    assert.ok(!JSON.stringify([...out.issues]).includes('private'));
});

test('do not expose provider errors as model replies', async () => {
    ctx.generateRaw = async () => { throw new Error('private connection info'); };
    const details = [];
    await aiTranslateNeed(need(1), () => {}, () => false, new Map(), null, 'keywords', null,
        { ids:[''], limit:1, pauseUntil:0, onIssue: d => details.push(d) });
    assert.equal(details.length, 1);
    assert.equal(details[0].raw, undefined);
    assert.ok(!JSON.stringify(details).includes('private'));
});
