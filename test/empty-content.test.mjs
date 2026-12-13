import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasBody, chooseEmptyEntries } from '../src/ui/empty-content.js';

test('use the actual entry body, not its title, keys or snippet', () => {
    for (const content of [undefined, null, '', '  \n\t', '\u00a0\u200b\ufeff']) {
        assert.equal(hasBody({ content, comment: 'Marker', key: ['term'] }), false);
    }
    assert.ok(hasBody({ content: ' '.repeat(500) + '내용' }));
    assert.ok(hasBody({ content: '{{char}}' }));
});

test('no blank entries require no popup', async () => {
    const selected = await chooseEmptyEntries({ callGenericPopup: () => assert.fail() }, []);
    assert.equal(selected.size, 0);
});
