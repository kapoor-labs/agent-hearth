import { get, post } from './api.js';
import { h, icon, redraw } from './dom.js';
import { button, field, input, plural, showErrors, uid } from './ui.js';

/** Lets the user walk through this computer's folders. Resolves to a full path, or null when they go back. */
function pickFolder({ title, start, recent }) {
  return new Promise((resolve) => {
    let at = null;
    let picked = null;
    let turn = 0;
    const heading = uid('dialog');
    const status = h('p', { class: 'sr', role: 'status' });
    const shortcuts = h('div', { class: 'folder-shortcuts' });
    const list = h('ul', { class: 'folder-list', 'aria-label': 'Folders here' });
    const address = input('', () => {}, { spellcheck: 'false', autocapitalize: 'off' });
    const up = button('Up one folder', { icon: 'up', kind: 'plain icon-only', onclick: () => open(at.parent, { from: at.name }) });
    const use = button('Use this folder', { icon: 'check', disabled: true, onclick: async () => { if (await arrive()) { picked = at.path; box.close(); } } });
    const making = h('div');
    const where = h('form', { class: 'folder-address', onsubmit: (event) => { event.preventDefault(); arrive(); } }, up,
      field({ label: 'Folder', name: 'path', control: address, help: 'You can also type or paste a path here.' }),
      button('Go', { kind: 'plain', type: 'submit' }));

    /** The buttons in the list share one tab stop, and the arrow keys move between them. */
    const rows = () => [...list.querySelectorAll('button')];
    const stopAt = (row) => { for (const other of rows()) other.tabIndex = other === row ? 0 : -1; };
    list.addEventListener('keydown', (event) => {
      const all = rows();
      const index = all.indexOf(document.activeElement);
      const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: all.length - 1 }[event.key];
      if (next === undefined || !all.length) return;
      event.preventDefault();
      const row = all[Math.max(0, Math.min(next, all.length - 1))];
      stopAt(row);
      row.focus();
    });

    function show(found, { from, focus = true } = {}) {
      at = found;
      address.value = found.path;
      up.disabled = !found.parent;
      use.disabled = false;
      showErrors(where, {});
      making.replaceChildren();
      redraw(shortcuts, [...found.places, ...recent.map((path) => ({ name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path, path, recent: true }))].map((place) => button(place.name, { icon: place.recent ? 'clock' : 'folder', kind: 'plain', key: place.path, title: place.recent ? `Used before: ${place.path}` : place.path, onclick: () => open(place.path) })));
      list.replaceChildren(...(found.folders.length ? found.folders.map(({ name, path, git }) => h('li', null, h('button', { type: 'button', tabindex: '-1', onclick: () => open(path) }, icon('folder'), h('span', null, name), git && h('span', { class: 'quiet small' }, 'Git project')))) : [h('li', { class: 'quiet' }, 'There are no folders in here.')]));
      list.scrollTop = 0;
      const row = rows().find((item, index) => found.folders[index].name === from) ?? rows()[0];
      if (row) stopAt(row);
      if (focus) (row ?? use).focus();
      status.textContent = `${found.name}, ${plural(found.folders.length, 'folder')}`;
    }

    async function open(path, { nearest = false, ...options } = {}) {
      const mine = ++turn;
      list.setAttribute('aria-busy', 'true');
      try {
        const found = await get(`/folders?path=${encodeURIComponent(path)}&nearest=${nearest ? 1 : 0}`);
        if (mine === turn) show(found, options);
        return mine === turn;
      } catch (error) {
        if (mine === turn) showErrors(where, { path: error.message });
        return false;
      } finally { if (mine === turn) list.removeAttribute('aria-busy'); }
    }
    /** Goes to what is typed in the address, unless that is where we are. */
    const arrive = () => {
      if (!at || address.value.trim() !== at.path) return open(address.value);
      showErrors(where, {});
      return true;
    };

    function askName() {
      const name = input('', () => {}, { spellcheck: 'false' });
      const form = h('form', { class: 'folder-new', onsubmit: async (event) => {
        event.preventDefault();
        try { show(await post('/folders', { parent: at.path, name: name.value })); } catch (error) { showErrors(form, { name: error.message }); }
      } }, field({ label: `New folder in ${at.name}`, name: 'name', control: name }), button('Create', { kind: 'plain', type: 'submit' }));
      redraw(making, form);
      name.focus();
    }

    const box = h('dialog', { class: 'folder-picker', 'aria-labelledby': heading, onclose: () => { turn = -1; box.remove(); resolve(picked); } },
      h('h2', { id: heading }, title), shortcuts, where, list, making, status,
      h('div', { class: 'actions' }, button('New folder', { icon: 'plus', kind: 'text', onclick: () => at && askName() }), button('Cancel', { kind: 'plain', onclick: () => box.close() }), use));
    document.body.append(box);
    box.showModal();
    open(start, { nearest: true });
  });
}

/** A field for a folder on this computer. `empty` says what happens without one, and also makes it possible to clear it. */
export function folderField({ label, name, value, onchange, help, empty, recent = [] }) {
  const id = uid();
  const shown = h('span', { class: 'folder-path' });
  const verb = h('span', { class: 'folder-verb' });
  const chooser = h('button', { type: 'button', class: 'folder-button', id, 'data-key': `folder-${name}`, onclick: async () => {
    const picked = await pickFolder({ title: label, start: value, recent });
    if (picked && picked !== value) set(picked); else if (picked) settle();
    chooser.focus();
  } }, icon('folder'), shown, verb);
  const clear = button('Clear', { icon: 'cross', kind: 'plain icon-only', key: `clear-${name}`, title: `Clear ${label.toLowerCase()}`, onclick: () => { set(''); chooser.focus(); } });
  const node = field({ label, name, optional: empty !== undefined, control: chooser, help });
  const row = h('div', { class: 'folder-row' });
  chooser.replaceWith(row);
  row.append(chooser, clear);

  /** A message goes away once another folder is chosen. */
  const settle = () => { showErrors(node, {}); };
  function draw() {
    shown.textContent = value || empty || 'None chosen';
    shown.classList.toggle('quiet', !value);
    verb.textContent = value ? 'Change' : 'Choose folder';
    chooser.setAttribute('aria-label', `${label}: ${shown.textContent}. ${verb.textContent}`);
    clear.hidden = empty === undefined || !value;
  }
  function set(next) { value = next; draw(); settle(); onchange(next); }
  draw();
  return node;
}
