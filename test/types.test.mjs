import assert from 'node:assert/strict';
import { classify } from '../src/ui/types.js';
import { ENTRY_RULE, buildAIPrompt, buildAIChunks } from '../src/translate.js';

const ctx = { extensionSettings: {} };
globalThis.SillyTavern = { getContext: () => ctx };
for (const [comment, content, expected] of [
    ['인물: A', '', 'person'], ['', '[Profile: A]', 'person'],
    ['가문: B', '', 'faction'], ['B', '[Clan: B]', 'faction'],
    ['Location - C', '', 'place'], ['세계관: D', '[Profile: A]', 'world'],
    ['Library', '일반 내용\n지역: C', 'other'], ['인물상', '', 'other'],
]) assert.equal(classify({comment, content}), expected);

const entries = ['rule-A', 'rule-B'].map((rule, uid) =>
    ({ uid, key: ['shared'], [ENTRY_RULE]: rule, wiktRule: 'unused' }));
const need = new Map([['en', new Map(entries.map(e => ['shared\0' + e.uid, e]))]]);
const chunks = buildAIChunks(need, null, 'keywords');
const {prompt, order} = buildAIPrompt(chunks[0], ['en'], null, 'keywords');
assert.deepEqual(order, [...need.get('en').keys()]);
assert.match(prompt, /rule-A\n1\. shared[\s\S]+rule-B\n2\. shared/);
assert.doesNotMatch(prompt, /unused|\0/);
assert.equal(JSON.stringify(entries).includes('rule-A'), false);
