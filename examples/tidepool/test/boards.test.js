import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { addBoard, addCard, allBoards, deleteBoard, getBoard, loadBoards, toggleCard } from '../src/boards.js';

beforeEach(() => loadBoards([]));

test('a new board starts without cards', () => {
  const board = addBoard('Garden', ['home']);
  assert.deepEqual(getBoard(board.id), { id: 1, title: 'Garden', tags: ['home'], cards: [] });
});

test('a deleted board is gone', () => {
  const board = addBoard('Garden');
  deleteBoard(board.id);
  assert.equal(allBoards().length, 0);
});

test('a card can be done and not done again', () => {
  const board = addBoard('Garden');
  const card = addCard(board.id, 'Order seeds');
  toggleCard(board.id, 0);
  assert.equal(card.done, true);
  toggleCard(board.id, 0);
  assert.equal(card.done, false);
});

test('new boards never reuse the number of a saved one', () => {
  loadBoards([{ id: 7, title: 'Saved', tags: [], cards: [] }]);
  assert.equal(addBoard('Next').id, 8);
});
