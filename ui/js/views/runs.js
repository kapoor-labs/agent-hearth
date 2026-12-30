import { get } from '../api.js';
import { go } from '../app.js';
import { BASE, h, redraw } from '../dom.js';
import { button, choose, HARNESS, input, pageHead, plural, runRow, uid } from '../ui.js';

const SHOW = [['', 'All'], ['outcome=results', 'Found something'], ['outcome=review', 'Needs review'], ['outcome=nothing', 'Nothing to report'], ['status=failed', 'Failed'], ['status=cancelled', 'Cancelled'], ['status=skipped', 'Skipped']];

export async function runsView(context) {
  const { page, query } = context;
  const list = h('div');
  const tabs = h('nav', { class: 'pills', 'aria-label': 'Filter by result' });
  const with_ = (changes) => {
    const next = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) if (value) next.set(key, value); else next.delete(key);
    return `/runs${next.size ? `?${next}` : ''}`;
  };
  const labelled = (label, control) => { control.id = uid('filter'); return h('div', null, h('label', { for: control.id }, label), control); };
  const set = (key) => (value) => go(with_({ [key]: value, offset: '' }), { replace: true });
  const known = await get('/runs');
  let typing;
  const search = input(query.get('q'), (value) => {
    clearTimeout(typing);
    typing = setTimeout(() => { query.set('q', value); if (!value) query.delete('q'); query.delete('offset'); history.replaceState(null, '', BASE + with_({})); refresh(); }, 250);
  }, { type: 'search', placeholder: 'Name, result or error' });
  context.onLeave(() => clearTimeout(typing));
  const current = query.get('outcome') ? `outcome=${query.get('outcome')}` : query.get('status') ? `status=${query.get('status')}` : '';

  // Drawn with the list, so the links keep whatever has been typed in the search box.
  const drawTabs = () => redraw(tabs, SHOW.map(([value, label]) => {
    const [key, wanted] = value.split('=');
    return h('a', { class: 'pill', href: with_({ outcome: '', status: '', offset: '', ...(key ? { [key]: wanted } : {}) }), 'aria-current': value === current && 'true' }, label);
  }));

  redraw(page, [
    pageHead({ title: query.get('tests') ? 'Test runs' : 'Runs', lede: query.get('tests') ? 'Runs you started from “Try it” in the library.' : 'Everything your automations have done, newest first.', actions: query.get('tests') ? h('a', { class: 'btn plain', href: '/runs' }, 'Back to runs') : h('a', { class: 'btn text', href: '/runs?tests=1' }, 'Show test runs') }),
    tabs,
    h('div', { class: 'section filters' },
      labelled('Search', search),
      labelled('Automation', choose(query.get('automation'), [['', 'All automations'], ...known.automations.map((item) => [item.id, item.name])], set('automation'))),
      labelled('Started', choose(query.get('trigger'), [['', 'Any way'], ['schedule', 'On schedule'], ['manual', 'By you'], ['cli', 'From the terminal']], set('trigger'))),
      labelled('Runs on', choose(query.get('harness'), [['', 'Either'], ...Object.entries(HARNESS)], set('harness'))),
      labelled('When', choose(query.get('days'), [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days']], set('days')))),
    list,
  ]);
  const refresh = await context.live(() => get(`/runs?${query}`), ({ total, runs }) => {
    const offset = Number(query.get('offset')) || 0;
    drawTabs();
    redraw(list, [
      h('p', { class: 'small quiet', role: 'status' }, plural(total, 'run')),
      runs.length ? h('ul', { class: 'rows' }, runs.map((run) => runRow(run))) : h('p', { class: 'empty' }, query.size ? 'No runs match these filters.' : 'Nothing has run yet.'),
      total > 40 && h('div', { class: 'actions section' }, offset > 0 && button('Newer', { icon: 'back', kind: 'plain', onclick: () => go(with_({ offset: Math.max(0, offset - 40) })) }), offset + 40 < total && button('Older', { kind: 'plain', onclick: () => go(with_({ offset: offset + 40 })) }), h('span', { class: 'small quiet num' }, `${offset + 1} to ${Math.min(total, offset + 40)}`)),
    ]);
  });
}
