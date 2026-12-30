import { get, post } from '../api.js';
import { h, icon, redraw } from '../dom.js';
import { button, toast, whenInline } from '../ui.js';

/** Shows whether each CLI is installed and signed in, with the way to fix it when it isn't. */
export async function harnessPanel() {
  const box = h('div');
  const draw = (items) => redraw(box, [
    h('ul', { class: 'rows' }, items.map((item) => {
      const works = item.lastTest?.ok;
      const [look, label] = !item.installed ? ['wait', 'Not installed'] : works ? ['good', 'Working'] : item.lastTest ? ['bad', 'Not working'] : item.signedIn === false ? ['bad', 'Signed out'] : ['wait', 'Not tested'];
      return h('li', { class: 'row' }, h('div', null, h('h3', null, item.label), h('p', { class: 'meta' }, item.version && h('span', null, `Version ${item.version}`), item.lastTest && h('span', null, `Tested ${whenInline(item.lastTest.at)}`)),
        !item.installed && h('p', { class: 'sub' }, 'Install: ', h('code', null, item.install.command), ' ', h('a', { href: item.install.docs, target: '_blank', rel: 'noreferrer' }, 'Instructions')),
        item.installed && !works && h('p', { class: 'sub' }, item.lastTest?.message, item.lastTest ? ' ' : '', 'To sign in, run ', h('code', null, item.install.signIn), ' in a terminal.')),
      h('div', { class: 'actions' }, h('span', { class: `stamp ${look}` }, look === 'good' && icon('check'), label), item.installed && button('Test', { icon: 'play', kind: 'plain', key: `test-${item.id}`, title: 'Asks for a one-word reply. Uses a little of your allowance.', onclick: async () => {
        const result = await post(`/harnesses/${item.id}/test`);
        toast(result.ok ? `${item.label} answered.` : result.message, result.ok ? 'check' : 'alert');
        draw(await get('/harnesses?fresh=1'));
      } })));
    })),
    h('div', { class: 'actions' }, button('Check again', { icon: 'refresh', kind: 'text', onclick: async () => draw(await get('/harnesses?fresh=1')) }), h('span', { class: 'small quiet' }, 'You only need one of them. A test uses a little of your AI allowance.')),
  ]);
  draw(await get('/harnesses'));
  return box;
}
