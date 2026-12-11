// node test/aliases.test.mjs — checks the rules that find other names (자·호…) in entry content.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// index.js runs inside SillyTavern, so take just the helpers and the alias rules out of it
const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const part = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const extractAliases = new Function(`${part('const RE_HANGUL', 'const splitInput')}${part('// ---------- other names', '// ---------- Wikidata')}return extractAliases;`)();

const found = (content, key = [], known = []) => extractAliases({ content, key, keysecondary: [] }, [...known, ...key]).map((x) => `${x.t}:${x.kind}`);

// Bug report (1.0.12): 字 meaning "handwriting / written character" in prose was read as a courtesy name.
assert.deepEqual(found('# CHEN GONG (陳宮)\n\nCourtesy name: Gongtai (公臺)\n\n## Basic Information\n\n- Current Office: Serves Lü Bu\n\n他说：“你的字更难看。”', ['진궁', '陳宮'], ['# 진궁']),
    ['公臺:자(字)']);
assert.deepEqual(found('# ZHUGE LIANG (諸葛亮)\n\nCourtesy name: Kongming (孔明) — already chosen within the family\n\n他把这个字写坏了。', ['공명', '孔明'], ['# 공명']),
    []); // 孔明 is already a keyword
assert.deepEqual(found('# ZHUGE LIANG (諸葛亮)\n\nCourtesy name: Kongming (孔明)\nArt name: Wolong (臥龍)\nChildhood name — Ah Liang (阿亮)'),
    ['孔明:자(字)', '臥龍:호(號)', '阿亮:아명']);
assert.deepEqual(found('Courtesy name: none yet. Zhuge Liang (諸葛亮)'), []);

// Rules that already worked keep working.
assert.deepEqual(found('청명은 화산파의 제자. 자는 맹덕(孟德). 호: 와룡. 字孟德.', ['청명']), ['맹덕:자(字)', '孟德:자(字)', '와룡:호(號)']);
assert.deepEqual(found('曹操，字孟德，小字阿瞞。'), ['孟德:자(字)', '阿瞞:아명']);
assert.deepEqual(found('諸葛亮字孔明，琅琊陽都人。', ['諸葛亮']), ['孔明:자(字)']);
assert.deepEqual(found('他寫的字很漂亮，號稱第一。'), []);
assert.deepEqual(found('조조(曹操)는 위나라 군주.', ['조조']), ['曹操:한자 표기']);
// 1.0.14: the other spelling can stand outside the brackets, or with no brackets at all.
assert.deepEqual(found('Courtesy name: 公臺 (Gongtai)'), ['公臺:자(字)']);
assert.deepEqual(found('**Courtesy name:** 公臺\nArt name — 臥龍'), ['公臺:자(字)', '臥龍:호(號)']);
assert.deepEqual(found('He studied martial art names like 華山劍法.'), []);
assert.deepEqual(found('**자**: 공대(公臺)\n호 — 臥龍(와룡)'), ['공대:자(字)', '公臺:자(字)', '臥龍:호(號)', '와룡:호(號)']);
assert.deepEqual(found('진궁의 자는 공대이다.', ['진궁']), ['공대:자(字)']);
assert.deepEqual(found('陳宮(진궁)은 여포의 책사.', ['진궁']), ['陳宮:한자 표기']);
assert.deepEqual(found('曹操(조조)는 위나라 군주.', ['曹操']), ['조조:한글 표기']);

// 1.0.15: 字 after a quote mark or colon is still handwriting when an adverb follows (“字更難看”).
assert.deepEqual(found('他說：“字更難看。”\n- Handwriting: 字也不好'), []);
console.log('aliases: ok');
