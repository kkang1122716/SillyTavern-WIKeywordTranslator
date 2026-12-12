// node test/scripts.test.mjs — checks the character ranges that tell Hangul, Han, kana and Latin apart.
import assert from 'node:assert/strict';
import { RE_HAN, RE_HANGUL, RE_KANA, scriptOf } from '../src/core.js';

assert.ok(RE_HAN.test('甲') && RE_HAN.test('豈') && RE_HAN.test('﫿') && RE_HAN.test('㐀'));
assert.ok(!RE_HAN.test('가') && !RE_HAN.test('あ') && !RE_HAN.test('A'));
assert.ok(RE_HANGUL.test('가') && !RE_HANGUL.test('甲'));
assert.ok(RE_KANA.test('あ') && RE_KANA.test('カ') && !RE_KANA.test('甲'));
assert.equal(scriptOf('예시'), scriptOf('견본'));
assert.notEqual(scriptOf('예시'), scriptOf('例示'));
console.log('scripts: ok');
