import { get, post, put, remove } from '../api.js';
import { go } from '../app.js';
import { state } from '../state.js';
import { h, redraw } from '../dom.js';
import { button, choose, confirmBox, emptyState, field, input, linkButton, pageHead, pills, plural, section, showErrors, toast, whenInline } from '../ui.js';

const TYPES = [['smtp', 'Email'], ['mcp', 'Tool server (MCP)'], ['copilot-mcp', 'Already in Copilot CLI'], ['apikey', 'API key']];
const ABOUT = {
  smtp: 'Lets automations email you results. Nothing is sent to anyone outside your approved recipients.',
  mcp: 'Gives agents extra tools, on Copilot CLI and Claude Code.',
  'copilot-mcp': 'Uses a server you already set up in Copilot CLI, including ones you signed in to in the browser. Agents on Claude Code can’t use it.',
  apikey: 'Passes one secret value to the agents and scripts you choose.',
};
const detail = (entry) => ({ smtp: () => `${entry.from} through ${entry.host}`, mcp: () => (entry.transport === 'http' ? entry.url : [entry.command, ...entry.args].join(' ')), 'copilot-mcp': () => `“${entry.server}” in Copilot CLI`, apikey: () => entry.variable }[entry.type]());
const statusText = (entry) => (entry.status ? h('span', { class: `stamp ${entry.status.ok ? 'good' : 'bad'}` }, entry.status.ok ? (entry.type === 'apikey' ? 'Saved' : 'Working') : 'Not working') : h('span', { class: 'stamp wait' }, 'Not tested'));
const testButton = (id, after) => button('Test', { icon: 'refresh', kind: 'plain', key: `test-${id}`, onclick: async () => { const result = await post(`/connections/${id}/test`); toast(result.message, result.ok ? 'check' : 'alert'); await after?.(); } });

/** Brings over mail settings from an older .env file. Nothing is saved until the user says so. */
export function mailImport({ file = '', done }) {
  const box = h('div', { class: 'form' });
  let where = file;
  const ask = () => redraw(box, [
    field({ label: 'Settings file', name: 'file', control: input(where, (value) => { where = value; }, { spellcheck: 'false', placeholder: '/path/to/project/.env' }), help: 'A .env file with SMTP_HOST, SMTP_USER and SMTP_PASS.' }),
    h('div', { class: 'actions field' }, button('Read it', { kind: 'plain', onclick: async () => {
      try { const found = await post('/connections/mail-scan', { file: where }); offer(found); } catch (error) { if (error.fields?.file) showErrors(box, error.fields); else throw error; }
    } })),
  ]);
  const offer = (found) => redraw(box, h('div', { class: 'notice field' }, h('div', null, h('p', null, h('b', null, found.user), ` through ${found.host}`), h('p', { class: 'small' }, found.hasPassword ? `The saved password was found. It will be moved into ${state.settings?.secretStore}. Results can be sent to ${found.recipient}.` : 'No saved password was found. Add this account by hand instead.')),
    h('div', { class: 'actions' }, found.hasPassword && button('Use this account', { icon: 'check', onclick: async () => {
      const { connection } = await post('/connections/mail-import', { file: where });
      state.mailFile = '';
      state.settings = await get('/settings');
      const result = await post(`/connections/${connection.id}/test`);
      toast(result.ok ? `${connection.name} is connected. ${result.message}` : result.message, result.ok ? 'check' : 'alert');
      await done(connection);
    } }), button('Choose another file', { kind: 'text', onclick: ask }))));
  ask();
  if (file) post('/connections/mail-scan', { file }).then(offer, () => {});
  return box;
}

export async function connectionsView(context) {
  const { page } = context;
  let load = async () => {};
  load = await context.live(() => get('/connections'), ({ connections, secretStore }) => redraw(page, [
    pageHead({ title: 'Connections', lede: `Email, tools and keys your automations use. Passwords are kept in ${secretStore}, and only reach the steps you allow.`, actions: linkButton('New connection', '/connections/new', { icon: 'plus' }) }),
    state.mailFile && h('div', { class: 'notice' }, h('div', null, h('b', null, 'Mail settings found nearby. '), 'You can reuse the email account from your earlier automation.'), linkButton('Look at them', '/connections/new?type=smtp&import=1', { kind: 'plain' })),
    connections.length ? h('ul', { class: 'rows' }, connections.map((entry) => h('li', { class: 'row link-row' }, h('div', null, h('h3', null, h('a', { href: `/connections/${entry.id}`, 'data-key': entry.id }, entry.name)), h('p', { class: 'sub' }, detail(entry)), entry.status && !entry.status.ok && h('p', { class: 'sub' }, entry.status.message),
      h('p', { class: 'meta' }, h('span', null, TYPES.find(([type]) => type === entry.type)[1]), entry.status && h('span', null, `Tested ${whenInline(entry.status.at)}`), entry.usedAt && h('span', null, `Last used ${whenInline(entry.usedAt)}`), h('span', null, entry.usedBy.length ? `Used in ${plural(entry.usedBy.length, 'place')}` : 'Not used yet'))),
      h('div', { class: 'actions' }, statusText(entry), testButton(entry.id, () => load())))))
      : emptyState('No connections yet', 'You only need one when an automation should email you, use a tool server, or call a service with a key.', linkButton('Add a connection', '/connections/new', { kind: 'plain' })),
  ]));
}

const splitArgs = (text) => (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((part) => part.replace(/^(["'])(.*)\1$/, '$2'));
const joinArgs = (args) => args.map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(' ');

export async function connectionEditor(context, id) {
  const { page, query } = context;
  const { connections, copilotServers, secretStore } = await get('/connections');
  const saved = id ? connections.find((entry) => entry.id === id) : null;
  if (id && !saved) throw new Error('This connection no longer exists.');
  const draft = saved ? { ...saved, args: joinArgs(saved.args ?? []), headers: (saved.headerNames ?? []).map((name) => ({ name, value: '', kept: true })), env: (saved.envNames ?? []).map((name) => ({ name, value: '', kept: true })) }
    : { type: TYPES.some(([type]) => type === query.get('type')) ? query.get('type') : 'smtp', name: '', host: 'smtp.gmail.com', port: 587, user: '', from: '', password: '', transport: 'http', url: '', headers: [], command: '', args: '', env: [], server: copilotServers[0] ?? '', variable: '', value: '' };
  for (const key of ['status', 'usedAt', 'usedBy']) delete draft[key];
  let last = JSON.stringify(draft);
  const dirty = () => JSON.stringify(draft) !== last;
  const status = h('span', { class: 'state', role: 'status' });
  const changed = () => { status.textContent = dirty() ? 'Unsaved changes' : ''; };
  context.guard(dirty);
  context.title(saved?.name ?? 'New connection');
  const form = h('div', { class: 'form' });
  const set = (key, again) => (value) => { draft[key] = value; changed(); if (again) draw(); };
  const secret = (key, label, help) => field({ label, name: key, help: saved ? h('span', null, 'Leave empty to keep the saved one. ', help) : help, control: input(draft[key] ?? '', set(key), { type: 'password', autocomplete: 'new-password' }) });
  const pairs = (key, title, help, example) => h('fieldset', { 'data-field': key }, h('legend', { class: 'legend' }, title), h('p', { class: 'help quiet small' }, help), draft[key].map((entry, index) => h('div', { class: 'pair' },
    field({ label: 'Name', control: input(entry.name, (value) => { entry.name = value; changed(); }, { 'data-key': `${key}-${index}`, spellcheck: 'false', placeholder: example }) }),
    h('div', { class: 'with-button' }, field({ label: 'Value', control: input(entry.value, (value) => { entry.value = value; changed(); }, { type: 'password', autocomplete: 'new-password', placeholder: entry.kept ? 'Saved' : '' }) }), button(`Remove ${entry.name || 'row'}`, { icon: 'trash', kind: 'plain icon-only', onclick: () => { draft[key].splice(index, 1); changed(); draw(); } })))),
  h('div', { class: 'field' }, button(`Add ${title.toLowerCase().replace(/s$/, '')}`, { icon: 'plus', kind: 'plain', onclick: () => { draft[key].push({ name: '', value: '' }); changed(); draw(); form.querySelector(`[data-key="${key}-${draft[key].length - 1}"]`).focus(); } })));

  function draw() {
    redraw(form, [
      !saved && h('fieldset', null, h('legend', { class: 'legend' }, 'Type'), pills('Type', draft.type, TYPES.filter(([type]) => type !== 'copilot-mcp' || copilotServers.length), set('type', true))),
      h('p', { class: 'field quiet' }, ABOUT[draft.type]),
      !saved && draft.type === 'smtp' && h('details', { class: 'field', 'data-key': 'import', open: query.get('import') === '1' }, h('summary', null, 'Reuse an account from an earlier project'), importer),
      field({ label: 'Name', name: 'name', control: input(draft.name, set('name'), { placeholder: { smtp: 'Gmail', mcp: 'GitHub tools', 'copilot-mcp': 'Calendar', apikey: 'Weather' }[draft.type] }) }),
      draft.type === 'smtp' && [
        h('div', { class: 'pair' }, field({ label: 'Mail server', name: 'host', control: input(draft.host, set('host'), { spellcheck: 'false' }) }), field({ label: 'Port', name: 'port', control: choose(String(draft.port), [['587', '587 (usual)'], ['465', '465'], ['2525', '2525']], (value) => set('port')(Number(value))) })),
        h('div', { class: 'pair' }, field({ label: 'Account', name: 'user', control: input(draft.user, set('user'), { spellcheck: 'false', placeholder: 'you@gmail.com' }) }), field({ label: 'Send as', name: 'from', optional: true, control: input(draft.from, set('from'), { type: 'email', placeholder: 'Same as the account' }) })),
        secret('password', 'Password', h('span', null, 'Gmail needs an app password, not your normal one. ', h('a', { href: 'https://myaccount.google.com/apppasswords', target: '_blank', rel: 'noreferrer' }, 'Create one')))],
      draft.type === 'mcp' && [
        h('fieldset', null, h('legend', { class: 'legend' }, 'Where it runs'), pills('Where it runs', draft.transport, [['http', 'On the web'], ['stdio', 'On this computer']], set('transport', true))),
        draft.transport === 'http' ? [field({ label: 'Address', name: 'url', control: input(draft.url, set('url'), { type: 'url', spellcheck: 'false', placeholder: 'https://example.com/mcp' }) }), pairs('headers', 'Headers', 'Most servers want one called Authorization, with a value like “Bearer” and your token.', 'Authorization')]
          : [h('div', { class: 'pair' }, field({ label: 'Command', name: 'command', control: input(draft.command, set('command'), { spellcheck: 'false', placeholder: 'npx' }) }), field({ label: 'Arguments', optional: true, control: input(draft.args, set('args'), { spellcheck: 'false', placeholder: '-y some-mcp-server' }) })), pairs('env', 'Variables', 'Settings and keys the server reads when it starts.', 'API_TOKEN')]],
      draft.type === 'copilot-mcp' && field({ label: 'Server', name: 'server', control: choose(draft.server, copilotServers.map((name) => [name, name]), set('server')) }),
      draft.type === 'apikey' && [field({ label: 'Variable name', name: 'variable', control: input(draft.variable, set('variable'), { spellcheck: 'false', placeholder: 'WEATHER_API_KEY' }), help: 'Steps read the key from this environment variable.' }), secret('value', 'Key')],
      draft.type !== 'copilot-mcp' && h('p', { class: 'field small quiet' }, `Secrets are kept in ${secretStore}. Hearth never shows them again, and removes them from logs.`),
    ]);
  }
  const importer = mailImport({ file: state.mailFile, done: (connection) => go(`/connections/${connection.id}`, { replace: true, force: true }) });
  draw();

  const info = h('div');
  const refreshInfo = async () => {
    const entry = (await get('/connections')).connections.find((item) => item.id === id);
    if (!entry) return;
    const recipients = state.settings?.approvedRecipients ?? [];
    let to = recipients[0] ?? '';
    redraw(info, [
      h('div', { class: `notice ${entry.status && !entry.status.ok ? 'error' : ''}` }, h('div', null, statusText(entry), entry.status && h('p', { class: 'small' }, entry.status.message, ` Tested ${whenInline(entry.status.at)}.`)), testButton(id, refreshInfo)),
      entry.type === 'smtp' && section('Send a test email', null, h('div', { class: 'form' }, recipients.length ? [field({ label: 'To', control: choose(to, recipients.map((item) => [item, item]), (value) => { to = value; }) }), h('div', { class: 'actions field' }, button('Send test email', { icon: 'mail', kind: 'plain', onclick: async () => { await post(`/connections/${id}/send-test`, { to }); toast(`Sent to ${to}.`); } }))] : h('p', { class: 'field quiet' }, 'Add an approved recipient in ', h('a', { href: '/settings' }, 'Settings'), ' first.'))),
      entry.usedBy.length > 0 && section('Used by', null, h('ul', { class: 'rows' }, entry.usedBy.map((use) => h('li', { class: 'row' }, h('a', { href: use.kind === 'automations' ? `/automations/${use.id}` : `/library/${use.kind}/${use.id}` }, use.name))))),
    ]);
  };
  if (saved) await refreshInfo();

  redraw(page, [
    pageHead({ title: saved?.name ?? 'New connection', back: { href: '/connections', label: 'Connections' }, actions: saved && button('Delete', { icon: 'trash', kind: 'text danger', onclick: async () => {
      if (!(await confirmBox({ title: `Delete “${saved.name}”?`, message: 'Its saved password or key is removed too.', action: 'Delete', danger: true }))) return;
      await remove(`/connections/${id}`);
      toast('Deleted.');
      await go('/connections', { force: true });
    } }) }),
    info, saved ? section('Details', null, form) : form,
    h('div', { class: 'save-bar' }, status, button('Save and test', { icon: 'check', onclick: async () => {
      try {
        const body = { ...draft, args: splitArgs(draft.args ?? '') };
        const next = saved ? await put(`/connections/${id}`, body) : await post('/connections', body);
        last = JSON.stringify(draft);
        const result = await post(`/connections/${next.id}/test`);
        toast(`Saved. ${result.message}`, result.ok ? 'check' : 'alert');
        await go(`/connections/${next.id}`, { replace: true, force: true });
      } catch (error) { if (Object.keys(error.fields ?? {}).length) showErrors(form, error.fields); else throw error; }
    } })),
  ]);
}
