import { addBoard, addCard, allBoards, deleteBoard, loadBoards, toggleCard } from './boards.js';
import { byText, readTags } from './filter.js';

const KEY = 'tidepool';
const EXAMPLES = [
  { id: 1, title: 'Garden', tags: ['home'], cards: [{ text: 'Order seeds', done: true }, { text: 'Fix the tap', done: false }] },
  { id: 2, title: 'Trip to the coast', tags: ['travel'], cards: [{ text: 'Book the ferry', done: false }] },
  { id: 3, title: 'Reading list', tags: [], cards: [] },
];
const list = document.querySelector('#boards');
const search = document.querySelector('#search');

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

function save() {
  localStorage.setItem(KEY, JSON.stringify(allBoards()));
  draw();
}

function cardItem(board, card, index) {
  const box = make('input', { type: 'checkbox', checked: card.done, onchange: () => { toggleCard(board.id, index); save(); } });
  return make('li', {}, make('label', {}, box, ` ${card.text}`));
}

function boardItem(board) {
  const field = make('input', { name: 'text', ariaLabel: `New card on ${board.title}` });
  const form = make('form', { onsubmit: (event) => { event.preventDefault(); addCard(board.id, field.value); save(); } }, field, make('button', {}, 'Add card'));
  return make('li', { className: 'board' },
    make('h2', {}, board.title),
    make('p', { className: 'tags' }, board.tags.join(', ')),
    make('ul', {}, ...board.cards.map((card, index) => cardItem(board, card, index))),
    form,
    make('button', { className: 'delete', ariaLabel: `Delete ${board.title}`, onclick: () => { deleteBoard(board.id); save(); } }, 'Delete'));
}

function draw() {
  list.replaceChildren(...allBoards().filter(byText(search.value)).map(boardItem));
}

document.querySelector('#new-board').addEventListener('submit', (event) => {
  event.preventDefault();
  const { title, tags } = event.target.elements;
  addBoard(title.value, readTags(tags.value));
  event.target.reset();
  save();
});
search.addEventListener('input', draw);

loadBoards(JSON.parse(localStorage.getItem(KEY)) ?? EXAMPLES);
draw();
