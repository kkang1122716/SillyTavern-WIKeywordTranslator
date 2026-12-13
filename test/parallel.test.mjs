import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { makePlan, scheduleChunks } from '../src/parallel.js';
import { getSettings, speed } from '../src/core.js';
import { aiTranslateNeed, buildAIChunks } from '../src/translate.js';

const profiles = Array.from('abcde', id => ({ id, name: id }));
const mixed = { aiProfile: 'a', aiParallel: 2, aiDistribute: true, aiExtras: ['b'] };
const plan = () => makePlan(mixed, profiles);
const ctx = { extensionSettings: {}, ConnectionManagerRequestService: { getSupportedProfiles: () => profiles } };
globalThis.SillyTavern = { getContext: () => ctx };
const s = getSettings();
const chunks = Array.from({ length: 10 }, (_, uid) => [{ entry: {uid} }]);
const no = () => false;
const need = n => new Map([['en', new Map(Array.from({ length: n }, (_, i) => ['word'+i, {uid:i}]))]]);

test('defaults, missing profiles, batch limits and five-slot cap', () => {
    assert.deepEqual(makePlan(s, []).ids, ['']);
    assert.throws(() => makePlan({...mixed, aiProfile:''}, profiles));
    assert.throws(() => makePlan(mixed, profiles.slice(0,1)));
    assert.deepEqual(makePlan({...mixed, aiDistribute:false, aiParallel:9}, profiles).ids, Array(5).fill('a'));
    s.aiBatch = 220;
    assert.equal(speed('aiBatch'),100);
    s.largeBatch = true;
    assert.equal(speed('aiBatch'),200);
    const one = new Map([['en', new Map(Array.from({length:201},(_,i)=>['word'+i,{uid:1}]))]]);
    assert.equal(buildAIChunks(one).length,2);
});

test('out of order responses stay paired and use the approved profile ids', async () => {
    Object.assign(s, mixed, {aiBatch:5,aiDelay:0});
    let active=0, peak=0;
    const log=[];
    ctx.ConnectionManagerRequestService.sendRequest = async (id,messages) => {
        log.push(id);
        s.aiProfile = 'c';
        peak = Math.max(peak,++active);
        await sleep(id==='a'?35:1);
        active--;
        return JSON.stringify(Object.fromEntries([...messages[1].content.matchAll(/^(\d+)\. (word\d+)$/gm)].map(([,n,t])=>[n,{en:['T'+t]}])));
    };
    const out=await aiTranslateNeed(need(25),()=>{},no);
    assert.equal(peak,2);
    assert.equal(log.length,5);
    assert.deepEqual(log.slice(0,3),['a','b','b']);
    assert.ok(!log.includes('c'));
    for(let i=0;i<25;i++) assert.deepEqual(out.get('en\0word'+i),['Tword'+i]);
});

test('same profile parallelism and cancellation wait for sent requests', async () => {
    let stop=false, done=0;
    const p=makePlan({...mixed,aiDistribute:false},profiles);
    await scheduleChunks(chunks,null,p,0,()=>stop,async (i,id)=>{
        assert.equal(id,'a');
        await sleep(i?10:1); stop=true; done++;
    });
    assert.equal(done,2);
});

test('429 backs off and repeats only the limited chunk, including the final chunk', async () => {
    const original=Date.now;
    let now=1000;
    Date.now=()=>now;
    try {
        for (const failed of [0,9]) {
            const p=plan(), calls=[];
            await scheduleChunks(chunks,null,p,0,no,async(i,id)=>{
                calls.push([i,id,now]);
                if(i===failed && calls.filter(x=>x[0]===i).length===1)
                    throw new Error('API request failed',{ cause: { status:429,headers:new Headers({'Retry-After':'6'}) } });
            },async ms=>{ now+=ms; });
            const retries=calls.filter(x=>x[0]===failed);
            assert.equal(p.limit,1);
            assert.equal(calls.length,11);
            assert.equal(retries.length,2);
            assert.equal(retries[0][1],retries[1][1]);
            assert.ok(retries[1][2]-retries[0][2]>=6000);
        }
    } finally { Date.now=original; }
});

test('a failed request drains the other response before returning', async()=>{
    const done=[];
    await assert.rejects(scheduleChunks(chunks,null,plan(),0,no,async i=>{
        if(i===0) throw Error('failed');
        await sleep(10); done.push(i);
    }),/failed/);
    assert.deepEqual(done,[1]);
});

test('split context stays in order',async()=>{
    const seq=[];
    const parts=Array.from({length:5},(_,i)=>[{entry:{uid:0},end:i+1}]);
    await scheduleChunks(parts,null,plan(),0,no,async i=>{
        await sleep(i===0?15:1);seq.push(i);
    });
    assert.deepEqual(seq,[0,1,2,3,4]);
});

test('long rate limits stop without resending', async () => {
    let calls = 0;
    const p = plan();
    await assert.rejects(scheduleChunks(chunks.slice(0,1), null, p, 0, no, async () => {
        calls++;
        throw Object.assign(new Error('429'), {headers: new Headers({'Retry-After':'120'})});
    }), /429/);
    assert.equal(calls, 1);
});

test('linked items prefer the profile that translated their reference', async () => {
    const assigned = [];
    const link = {links: new Map([['1',new Set(['0'])]])};
    await scheduleChunks(chunks.slice(0,3), link, plan(), 0, no, async (i,id) => {
        assigned[i] = id;
        if (id === 'b') await sleep(10);
    });
    assert.deepEqual(assigned,['a','a','b']);
});
