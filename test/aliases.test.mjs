// node test/aliases.test.mjs — checks the rules that find other names (자·호…) in entry content.
import assert from 'node:assert/strict';
import { extractAliases } from '../src/names.js';

const found = (content, key = [], known = []) => extractAliases({ content, key, keysecondary: [] }, [...known, ...key]).map((x) => `${x.t}:${x.kind}`);

// Bug report (1.0.12): 字 meaning "handwriting / written character" in prose was read as a courtesy name.
assert.deepEqual(found('# SAMPLE A (甲乙)\n\nCourtesy name: LabelA (木水)\n\n## Basic Information\n\n- Current Office: Serves Example\n\n他说：“你的字更难看。”', ['가나', '甲乙'], ['# 가나']),
    ['木水:자(字)']);
assert.deepEqual(found('# SAMPLE B (丙丁戊)\n\nCourtesy name: LabelB (金土) — already chosen within the family\n\n他把这个字写坏了。', ['다라', '金土'], ['# 다라']),
    []); // 金土 is already a keyword
assert.deepEqual(found('# SAMPLE B (丙丁戊)\n\nCourtesy name: LabelB (金土)\nArt name: LabelC (日月)\nChildhood name — Label D (火星)'),
    ['金土:자(字)', '日月:호(號)', '火星:아명']);
assert.deepEqual(found('Courtesy name: none yet. Sample B (丙丁戊)'), []);

// Rules that already worked keep working.
assert.deepEqual(found('예시은 견본파의 제자. 자는 사아(乙水). 호: 자차. 字乙水.', ['예시']), ['사아:자(字)', '乙水:자(字)', '자차:호(號)']);
assert.deepEqual(found('甲木，字乙水，小字丙火。'), ['乙水:자(字)', '丙火:아명']);
assert.deepEqual(found('丙丁戊字金土，某地人。', ['丙丁戊']), ['金土:자(字)']);
assert.deepEqual(found('他寫的字很漂亮，號稱第一。'), []);
assert.deepEqual(found('카타(甲木)는 어느나라 군주.', ['카타']), ['甲木:한자 표기']);
// 1.0.14: the other spelling can stand outside the brackets, or with no brackets at all.
assert.deepEqual(found('Courtesy name: 木水 (LabelA)'), ['木水:자(字)']);
assert.deepEqual(found('**Courtesy name:** 木水\nArt name — 日月'), ['木水:자(字)', '日月:호(號)']);
assert.deepEqual(found('He studied martial art names like 標本劍法.'), []);
assert.deepEqual(found('**자**: 마바(木水)\n호 — 日月(자차)'), ['마바:자(字)', '木水:자(字)', '日月:호(號)', '자차:호(號)']);
assert.deepEqual(found('가나의 자는 마바이다.', ['가나']), ['마바:자(字)']);
assert.deepEqual(found('甲乙(가나)은 파하의 책사.', ['가나']), ['甲乙:한자 표기']);
assert.deepEqual(found('甲木(카타)는 어느나라 군주.', ['甲木']), ['카타:한글 표기']);

// 1.0.15: 字 after a quote mark or colon is still handwriting when an adverb follows (“字更難看”).
assert.deepEqual(found('他說：“字更難看。”\n- Handwriting: 字也不好'), []);
console.log('aliases: ok');
