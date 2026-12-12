// node test/snippet.test.mjs — checks which part of an entry "본문 일부" sends (character range or sub-headings).
import assert from 'node:assert/strict';
import { headingsOf, snippetLabel, snippetOf, snippetRanges } from '../src/snippet.js';

const claude = '# 클로드\n\n## BASIC: \n- 외형: 어쩌고\n- 별명: 구름이, 똑똑이\n\n## PERSONA\n(이하생략)\n\n# 제미니\n\n## **Basic**\n- 별명: 별, 쌍둥이\n';
const secs = (sections) => ({ by: 'sections', start: 0, chars: 20, sections, titles: sections });

// sub-headings: every matching section with the name heading above it, others left out
assert.equal(snippetOf(claude, secs(['basic'])), '# 클로드\n## BASIC: \n- 외형: 어쩌고\n- 별명: 구름이, 똑똑이\n# 제미니\n## **Basic**\n- 별명: 별, 쌍둥이');
assert.deepEqual(headingsOf(claude).map((h) => h.key), ['클로드', 'basic', 'persona', '제미니', 'basic']);
// an entry without the heading falls back to the character range
assert.deepEqual(snippetRanges('소제목 없는 본문', secs(['basic'])), { ranges: [[0, 9]], fallback: true });
// characters: start + length, one character each for 가 and a
assert.equal(snippetOf('가나다abc라마', { by: 'chars', start: 2, chars: 3 }), '다ab');
// a start past the end of a short entry sends its beginning
assert.equal(snippetOf('짧음', { by: 'chars', start: 50, chars: 10 }), '짧음');
assert.equal(snippetLabel({ by: 'chars', start: 0, chars: 300 }), '앞 300자');
assert.equal(snippetLabel(secs(['BASIC', 'PERSONA'])), '소제목 BASIC·PERSONA');
console.log('snippet: ok');
