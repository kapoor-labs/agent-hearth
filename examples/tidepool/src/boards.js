const boards = new Map();
let nextId = 1;

export const allBoards = () => [...boards.values()];
export const getBoard = (id) => boards.get(id);

/** Replaces every board, for example with the ones saved in the browser. */
export function loadBoards(saved) {
  boards.clear();
  for (const board of saved) boards.set(board.id, board);
  nextId = Math.max(0, ...boards.keys()) + 1;
}

export function addBoard(title, tags = []) {
  const board = { id: nextId++, title, tags, cards: [] };
  boards.set(board.id, board);
  return board;
}

export function deleteBoard(id) {
  boards.delete(id);
}

export function addCard(boardId, text) {
  const card = { text, done: false };
  boards.get(boardId).cards.push(card);
  return card;
}

export function toggleCard(boardId, index) {
  const card = boards.get(boardId).cards[index];
  card.done = !card.done;
}
