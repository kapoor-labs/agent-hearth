import { connect, get, onChange } from './api.js';
import { BASE, h, icon, redraw } from './dom.js';
import { state } from './state.js';
import { confirmBox, pageHead, toast } from './ui.js';
import { automationsView, automationView } from './views/automations.js';
import { automationEditor } from './views/automation-editor.js';
import { connectionEditor, connectionsView } from './views/connections.js';
import { importView, itemEditor, libraryView } from './views/library.js';
import { runView } from './views/run.js';
import { runsView } from './views/runs.js';
import { settingsView } from './views/settings.js';
import { todayView } from './views/today.js';
import { welcomeView } from './views/welcome.js';

const NAV = [['/', 'Today', 'today'], ['/automations', 'Automations', 'automations'], ['/runs', 'Runs', 'runs'], ['/library/agents', 'Library', 'library'], ['/connections', 'Connections', 'connections'], ['/settings', 'Settings', 'settings']];
const ROUTES = [
  [/^\/$/, 'Today', todayView], [/^\/welcome$/, 'Welcome', welcomeView],
  [/^\/automations$/, 'Automations', automationsView], [/^\/automations\/new$/, 'New automation', automationEditor],
  [/^\/automations\/([a-z0-9-]+)$/, 'Automation', automationView], [/^\/automations\/([a-z0-9-]+)\/edit$/, 'Edit automation', automationEditor],
  [/^\/runs$/, 'Runs', runsView], [/^\/runs\/([a-z0-9-]+)$/, 'Run', runView],
  [/^\/library\/import$/, 'Import', importView], [/^\/library(?:\/(agents|skills|scripts))?$/, 'Library', libraryView],
  [/^\/library\/(agents|skills|scripts)\/new$/, 'New', (context, kind) => itemEditor(context, kind)], [/^\/library\/(agents|skills|scripts)\/([a-z0-9-]+)$/, 'Edit', itemEditor],
  [/^\/connections$/, 'Connections', connectionsView], [/^\/connections\/new$/, 'New connection', (context) => connectionEditor(context)], [/^\/connections\/([a-z0-9-]+)$/, 'Connection', connectionEditor],
  [/^\/settings$/, 'Settings', settingsView],
];

const pathname = () => window.location.pathname.slice(BASE.length) || '/';
const main = document.getElementById('main');
const side = document.getElementById('side');
let leave = [];
let unsaved = () => false;
let turn = 0;
let offline;
let shown = window.location.href;

function drawNav(count = 0) {
  const here = pathname();
  const isHere = (href) => (href === '/' ? here === '/' : here.startsWith(href.split('/').slice(0, 2).join('/')));
  redraw(side, [
    h('a', { class: 'brand', href: '/', 'aria-label': 'Hearth, go to Today' }, h('img', { src: '/icon.svg', alt: '' }), h('span', null, 'Hearth')),
    h('nav', { class: 'nav', 'aria-label': 'Main' }, NAV.map(([href, label, name]) => h('a', { href, 'data-key': href, 'aria-current': isHere(href) && 'page' }, icon(name), label, href === '/' && count > 0 && h('span', { class: 'count' }, count, h('span', { class: 'sr' }, ' need attention'))))),
    h('p', { class: 'side-foot' }, 'Schedules keep running when this window is closed.'),
  ]);
}
let badge = 0;
async function refreshBadge() {
  try { badge = (await get('/badge')).attention; drawNav(badge); } catch { /* the offline notice covers this */ }
}

async function show() {
  const mine = ++turn;
  leave.splice(0).forEach((done) => done());
  unsaved = () => false;
  shown = window.location.href;
  const match = ROUTES.map(([pattern, title, view]) => ({ found: pattern.exec(pathname()), title, view })).find((entry) => entry.found);
  drawNav(badge);
  const page = h('div', null, h('p', { class: 'loading' }, 'Loading…'));
  main.replaceChildren(...(offline ? [offline] : []), page);
  window.scrollTo(0, 0);
  const context = {
    page, state, query: new URLSearchParams(window.location.search),
    title(text) { if (mine === turn) document.title = `${text} · Hearth`; },
    onLeave(done) { if (mine === turn) leave.push(done); else done(); },
    guard(isDirty) { unsaved = isDirty; },
    /** Loads now and again whenever anything changes, and draws only when the data is different. */
    async live(load, draw) {
      let last;
      let busy = false;
      let again = false;
      const refresh = async () => {
        if (busy) { again = true; return; }
        busy = true;
        try {
          const data = await load();
          const text = JSON.stringify(data);
          if (mine === turn && text !== last) { last = text; draw(data); }
        } finally { busy = false; if (again) { again = false; refresh().catch(() => {}); } }
      };
      context.onLeave(onChange(() => refresh().catch(() => {})));
      await refresh();
      return refresh;
    },
  };
  if (!match) { page.replaceChildren(pageHead({ title: 'There is nothing at this address', lede: 'It may have been renamed or deleted.', back: { href: '/', label: 'Today' } })); return; }
  context.title(match.title);
  try {
    await match.view(context, ...match.found.slice(1));
    if (mine === turn) page.querySelector('h1')?.focus({ preventScroll: true });
  } catch (error) {
    if (mine === turn) page.replaceChildren(pageHead({ title: 'This page couldn’t be shown', lede: error.message, back: { href: '/', label: 'Today' } }));
    if (!error.status) console.error(error);
  }
}

const mayLeave = async () => !unsaved() || confirmBox({ title: 'Leave without saving?', message: 'Your changes on this page will be lost.', action: 'Leave' });
export async function go(href, { replace = false, force = false } = {}) {
  if (!force && !(await mayLeave())) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', BASE + href);
  await show();
}
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
  const url = new URL(link.href);
  if (url.origin !== window.location.origin || !url.pathname.startsWith(`${BASE}/`) || url.pathname.startsWith(`${BASE}/api/`) || url.hash) return;
  event.preventDefault();
  go(url.pathname.slice(BASE.length) + url.search);
});
window.addEventListener('popstate', async () => {
  const target = window.location.href;
  if (unsaved()) {
    history.pushState(null, '', shown);
    if (!(await mayLeave())) return;
    history.replaceState(null, '', target);
  }
  show();
});
window.addEventListener('beforeunload', (event) => { if (unsaved()) event.preventDefault(); });

async function start() {
  try {
    const boot = await get('/bootstrap');
    Object.assign(state, { settings: boot.settings, mailFile: boot.mailFile });
    if (!boot.settings.onboarded && boot.empty && pathname() === '/') history.replaceState(null, '', `${BASE}/welcome`);
  } catch (error) { toast(error.message, 'alert'); }
  connect((online) => {
    if (online) { offline?.remove(); offline = null; } else if (!offline) { offline = h('p', { class: 'offline', role: 'alert' }, 'Hearth isn’t answering, so this page may be out of date. Schedules still run. Start the app again from the terminal to reconnect.'); main.prepend(offline); }
  });
  onChange(refreshBadge);
  await show();
}
start();
