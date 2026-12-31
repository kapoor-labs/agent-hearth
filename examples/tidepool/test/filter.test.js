import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byText, readTags } from '../src/filter.js';

test('text finds boards by title', () => {
  const boards = [{ title: 'Garden' }, { title: 'Trip' }];
  assert.deepEqual(boards.filter(byText('Gar')), [{ title: 'Garden' }]);
});

test('tags are split at commas and trimmed', () => {
  assert.deepEqual(readTags(' home, garden ,, '), ['home', 'garden']);
});
