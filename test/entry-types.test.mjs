import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeEntry } from '../src/entry-types.js';

const analyze = (content, comment = '') => analyzeEntry({ comment, content });

test('recognizes labels and distinct structured fields in four languages', () => {
    for (const [input, type] of [
        ['**외모**: a | 말투: b', 'person'],
        ['{"age":25,"speech_style":"b"}', 'person'],
        ['【年龄】25【性别】a', 'person'],
        ['成员：甲。盟友：乙', 'faction'],
        ['- Leader: x\n- Members: y', 'faction'],
        ['気候：a\n地形：b', 'place'],
        ['[角色：a]', 'person'], ['【組織】b', 'faction'],
        ['【世界観】c', 'world'], ['地域：x', 'place'],
    ]) {
        const result = analyze(input);
        assert.equal(result.type, type, input);
        assert.equal(result.status, 'auto', input);
    }
});

test('uncertain, repeated and conflicting fields stay unassigned', () => {
    for (const [body, types] of [
        ['나이: a\nAge: b\n年齢：c', ['person']],
        ['성격: a\n외모: b\n인구: c', ['person']],
        ['말투: a\n동맹: b', ['person','faction']],
        ['History: a\nRules: b\nEra: c', ['world']],
    ]) {
        const result = analyze(body);
        assert.equal(result.type, 'other');
        assert.equal(result.status, 'review');
        assert.deepEqual(result.candidates, types);
    }
});

test('prose, names and missing text are not type labels', () => {
    for (const body of ['', 'Family history is unclear.', 'Lore is incomplete.', '나이와 성격은 알려지지 않았다.', 'x'.repeat(8192) + '\nAge: a\nGender: b']) {
        assert.equal(analyze(body, 'A').status, 'unknown');
    }
});

test('show field names only, without retaining values or modifying the entry', () => {
    const result = analyzeEntry(Object.freeze({comment:'sample',content:'age: private\ngender: private'}));
    assert.equal(result.reason, '나이 · 성별');
    assert.doesNotMatch(JSON.stringify(result), /private|sample/);
});
