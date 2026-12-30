import { get, post } from '../api.js';
import { h, icon, redraw } from '../dom.js';
import { button, emptyState, linkButton, pageHead, plural, section, stamp, ticking, toast, when } from '../ui.js';
import { cancelButton, handledButton, scheduleButton, skipNextButton } from './actions.js';

const ICONS = { broken: 'alert', failed: 'alert', empty: 'minus', setup: 'alert', review: 'eye', schedule: 'clock', connection: 'connections' };
const TITLES = { failed: 'failed', review: 'needs your review', empty: 'keeps finding nothing', setup: 'isn’t ready to run', broken: 'can’t be read', connection: 'isn’t connecting' };

function attentionItem(item, refresh) {
  const run = item.runId && linkButton('See run', `/runs/${item.runId}`, { kind: 'plain' });
  const actions = {
    failed: () => [run, handledButton(item.runId, 'Dismiss', refresh)],
    review: () => [run, handledButton(item.runId, 'Mark as reviewed', refresh)],
    empty: () => [linkButton('Edit', `/automations/${item.id}/edit`, { kind: 'plain' }), item.scheduled && scheduleButton({ id: item.id, scheduleOn: true }, refresh), handledButton(item.runId, 'Dismiss', refresh)],
    setup: () => [linkButton('Fix', `/automations/${item.id}/edit`)],
    broken: () => [linkButton('Open', `/automations/${item.id}`, { kind: 'plain' })],
    schedule: () => [button('Repair', { icon: 'refresh', onclick: async () => { const health = await post('/schedule-health/repair'); toast(health.problems.length ? health.problems[0].message : 'Schedules are working again.', health.problems.length ? 'alert' : 'check'); await refresh(); } })],
    connection: () => [linkButton('Fix', `/connections/${item.id}`)],
  }[item.type]();
  const title = item.type === 'schedule' ? `Schedule problem: ${item.name}` : `${item.name} ${TITLES[item.type]}`;
  return h('li', null, icon(ICONS[item.type]), h('div', null, h('h3', null, title), h('p', null, item.message), item.at && h('p', { class: 'small quiet' }, when(item.at))), h('div', { class: 'actions' }, actions));
}

export async function todayView(context) {
  const { page } = context;
  let load = async () => {};
  const refresh = () => load();
  const draw = (data) => {
    const count = data.attention.length;
    const title = count ? h('span', null, h('mark', null, plural(count, 'thing')), count === 1 ? ' needs you' : ' need you') : data.running.length ? 'Work is under way' : 'All quiet';
    const { runs, useful, failed } = data.week;
    const lede = runs ? `In the last 7 days, ${plural(runs, 'run')} finished: ${useful} found something${failed ? `, ${failed} failed` : ''}.` : data.automationCount ? 'Nothing has run in the last 7 days.' : 'Create an automation to give your agents something to do.';
    redraw(page, [
      pageHead({ title, lede, actions: linkButton('New automation', '/automations/new', { icon: 'plus', kind: count || data.running.length ? 'plain' : '' }) }),
      count > 0 && h('ul', { class: 'attention', 'aria-label': 'Needs attention' }, data.attention.map((item) => attentionItem(item, refresh))),
      data.running.length > 0 && section('Running now', null, h('ul', { class: 'rows' }, data.running.map((run) => h('li', { class: 'row link-row' },
        h('div', null, h('h3', null, h('a', { href: `/runs/${run.id}`, 'data-key': run.id }, run.automation_name)), h('p', { class: 'sub' }, run.status === 'queued' ? 'Waiting to start' : run.step ? `Step ${run.step.index + 1} of ${run.stepCount}: ${run.step.name}` : 'Starting'), h('p', { class: 'meta' }, ticking(run))),
        h('div', { class: 'actions' }, stamp(run), cancelButton(run)))))),
      data.automationCount === 0 ? emptyState('No automations yet', 'An automation is a list of steps. Each step is a script, or an agent running on Copilot CLI or Claude Code. Start it yourself, or put it on a schedule.', linkButton('Start with an example', '/welcome'), linkButton('Start from scratch', '/automations/new', { kind: 'plain' }))
        : h('div', { class: 'split' },
          section('Recent runs', h('a', { href: '/runs' }, 'All runs'), data.recent.length ? h('ul', { class: 'rows' }, data.recent.map((run) => h('li', { class: 'row link-row' }, h('div', null, h('h3', null, h('a', { href: `/runs/${run.id}`, 'data-key': run.id }, run.automation_name)), h('p', { class: 'sub' }, run.error || run.summary), h('p', { class: 'meta' }, when(run.created_at), ticking(run))), stamp(run)))) : h('p', { class: 'empty quiet' }, 'Nothing has run yet.')),
          section('Up next', null, data.upcoming.length ? h('ul', { class: 'rows' }, data.upcoming.map((item) => h('li', { class: 'row' }, h('div', null, h('h3', null, h('a', { href: `/automations/${item.id}` }, item.name)), h('p', { class: 'sub' }, item.skipNext ? h('s', null, when(item.next)) : when(item.next), item.skipNext && ' will be skipped'), h('p', { class: 'meta' }, item.scheduleText)), skipNextButton(item, refresh)))) : h('p', { class: 'empty quiet' }, 'Nothing is scheduled.'))),
    ]);
  };
  load = await context.live(() => get('/today'), draw);
}
