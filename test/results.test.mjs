import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keywordSlot, resultPages } from '../src/ui/results.js';
import { requestReason } from '../src/translate.js';

test('edit only one exact token while retaining delimiters, order and user edits', () => {
    const replace = keywordSlot('first,  word ， word two, last', 'word');
    assert.equal(replace(' new ').value,'first,  new ， word two, last');
    for (const invalid of ['', 'first', 'LAST', 'a,b', 'a，b']) assert.ok(replace(invalid).error);
    assert.equal(keywordSlot('word two, last', 'word'), null);
    assert.equal(keywordSlot('word, word', 'word'), null);
    assert.equal(keywordSlot('a, b, c', 'b')('b').value,'a, b, c');
});

test('report provider categories without storing provider text', () => {
    assert.equal(requestReason(new Error('wrapped', {cause:{response:{status:403}}})), '접근 거부 (403)');
    assert.equal(requestReason(new Error('HTTP 429')), '요청 제한');
    assert.equal(requestReason(new Error('HTTP 503')), '서버 오류 (503)');
    assert.equal(requestReason(new Error('failed to fetch')), '네트워크 연결 실패');
    assert.ok(!requestReason(new Error('private content')).includes('private'));
});

test('page limits account for dense entries while keeping every field and edit intact', () => {
    const make = (n, m = 0) => ({ adds: { key: Array(n), keysecondary: Array(m) } });
    const rows = [make(140, 80), ...Array.from({length:29}, () => make(12))];
    rows[0].value = { key: 'modified' };
    const pages = resultPages(rows);
    assert.deepEqual(pages.map(p => p.length), [1,5,5,5,5,5,4]);
    assert.ok(pages.flat().every((r, i) => r === rows[i]));
    assert.equal(pages[0][0].adds.key.length, 140);
    assert.equal(pages[0][0].value.key, 'modified');
    assert.deepEqual(resultPages(Array.from({length:41}, () => make(1))).map(p => p.length), [40,1]);
    assert.deepEqual(resultPages([]), []);
});
