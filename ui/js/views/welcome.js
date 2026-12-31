import { get, post, put } from '../api.js';
import { go } from '../app.js';
import { state } from '../state.js';
import { h, redraw } from '../dom.js';
import { folderField } from '../folder.js';
import { button, pageHead, showErrors, toast } from '../ui.js';
import { mailImport } from './connections.js';
import { harnessPanel } from './harness.js';

const needs = (list = []) => [list.includes('agent') && 'Uses an agent.', list.includes('git') && 'Works on a branch of your Git project.', list.includes('email') && 'Can email you the result.'].filter(Boolean).join(' ');

export async function welcomeView(context) {
  const { page } = context;
  const [templates, panel, settings, { connections }] = await Promise.all([get('/templates'), harnessPanel(), get('/settings'), get('/connections')]);
  state.settings = settings;
  let { workspace } = settings;
  const folder = h('div');
  const ready = async (path) => {
    if (workspace !== settings.workspace || !settings.onboarded) {
      try { state.settings = await put('/settings', { workspace, onboarded: true }); } catch (error) { if (error.fields?.workspace) { showErrors(folder, error.fields); return; } throw error; }
    }
    await go(await path());
  };
  redraw(folder, folderField({ label: 'Workspace folder', name: 'workspace', value: workspace, onchange: (value) => { workspace = value; }, help: 'Your agents, skills, scripts and automations are kept here as plain files.' }));
  const mail = h('div');
  const drawMail = (connection) => redraw(mail, connection ? h('p', { class: 'field' }, `${connection.name} is connected (${connection.from}).`) : mailImport({ file: state.mailFile, done: drawMail }));
  drawMail(connections.find((entry) => entry.type === 'smtp'));
  const step = (number, title, ...children) => h('li', null, h('span', { class: 'knot', 'aria-hidden': 'true' }, number), h('h2', null, title), children);
  redraw(page, h('div', { class: 'welcome' },
    pageHead({ title: settings.onboarded ? 'Start with an example' : 'Give your agents a routine', lede: 'Hearth runs agents and scripts on this computer, when you want or on a schedule, and shows you what they did.' }),
    h('ol', { class: 'thread' },
      step(1, 'Check what your agents run on', panel),
      step(2, 'Choose where your files live', folder),
      step(3, 'Email, if you want it', h('p', { class: 'quiet' }, 'Reuse the account from an earlier automation, or skip this and add one later in Connections.'), mail),
      step(4, 'Pick something to start with', h('p', { class: 'quiet' }, 'You get your own copy to change. Nothing runs until you say so.'),
        h('div', null, templates.map((item) => h('div', { class: 'starter' }, h('div', null, h('h3', null, item.name), h('p', null, item.description), needs(item.needs) && h('p', { class: 'small quiet' }, needs(item.needs))), button('Use this', { kind: 'plain', key: item.id, onclick: () => ready(async () => { const made = await post(`/templates/${item.id}`); toast('Added. Have a look, then run it.'); return `/automations/${made.id}`; }) }))),
          h('div', { class: 'starter' }, h('div', null, h('h3', null, 'Something of your own'), h('p', null, 'Start with an empty automation.')), button('Start from scratch', { kind: 'plain', onclick: () => ready(async () => '/automations/new') })))))));
}
