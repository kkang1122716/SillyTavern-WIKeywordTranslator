import assert from 'node:assert/strict';
import { DEFAULT_RULES, LANGS, TARGET_RULES, SELF_CHECK } from '../src/constants.js';
import { getSettings } from '../src/core.js';
import { buildAIPrompt, aiTranslateNeed, makeLinkContext } from '../src/translate.js';

const calls = [];
const ctx = { extensionSettings: {}, generateRaw: async ({ prompt }) => {
    calls.push(prompt);
    return '{"1":{"en":["A"],"ko":[],"unsure":true}}';
} };
globalThis.SillyTavern = { getContext: () => ctx };
const s = getSettings();
const entry = { uid: 1, key: ['sample'], content: '' };
const preview = langs => buildAIPrompt([{entry, texts: entry.key}], langs).prompt;
assert.equal(s.aiSelfCheck, false);
for (const {code} of LANGS) {
    const prompt = preview([code]);
    assert.ok(prompt.includes(DEFAULT_RULES));
    assert.ok(!prompt.includes(SELF_CHECK));
    assert.ok(TARGET_RULES[code]);
    for (const [id, rule] of Object.entries(TARGET_RULES)) assert.equal(prompt.includes(rule), id === code);
}
const langs = ['en', 'ko'];
const need = new Map(langs.map(l => [l, new Map([['sample', entry]])]));
const link = makeLinkContext([entry]);
for (const enabled of [false, true, false]) {
    s.aiSelfCheck = enabled;
    calls.length = 0;
    const out = await aiTranslateNeed(need, () => {}, () => false, new Map(), link);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].includes(SELF_CHECK), enabled);
    assert.ok(langs.every(l => calls[0].includes(TARGET_RULES[l])));
    assert.ok(out.has('?\0sample'));
    assert.deepEqual(out.get('ko\0sample'), []);
    assert.equal(link.decided.size, 0);
}
s.aiRules = '사용자 설정';
assert.ok(preview(langs).includes(s.aiRules));
assert.ok(!preview(langs).includes(DEFAULT_RULES));
