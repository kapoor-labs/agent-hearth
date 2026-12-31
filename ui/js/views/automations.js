import { get, post, remove } from '../api.js';
import { go } from '../app.js';
import { state } from '../state.js';
import { h, redraw } from '../dom.js';
import { button, confirmBox, emptyState, exact, HARNESS, linkButton, pageHead, plural, progressText, section, stamp, toast, took, TRIGGERS, when, whenInline } from '../ui.js';
import { cancelButton, cloneButton, runNow, scheduleButton, skipNextButton } from './actions.js';

const nextText = (item) => (item.scheduleOn && item.next[0] ? (item.skipNext ? `Next run skipped, then ${when(item.next[1])}` : `Next: ${when(item.next[0])}`) : item.schedule.type === 'manual' ? '' : 'Paused');

const EMAILED = { always: ' after every run', useful: ' when it finds something, needs review or fails', problem: ' when it needs review or fails' };
const stepTitle = (step) => step.name || step.refName || (step.type === 'repeat' ? 'Repeat until approved' : 'Not chosen');
const stepLine = (step, mark, item) => h('li', null, h('span', { class: 'knot' }, mark), h('h3', null, stepTitle(step)), step.type === 'repeat'
  ? [h('p', { class: 'quiet small' }, `Repeats until the last step approves, ${plural(step.max, 'round')} at most`), h('ol', { class: 'thread inner' }, step.steps.map((inner, at) => stepLine(inner, 'abcdefghij'[at], item)))]
  : h('p', { class: 'quiet small' }, step.role === 'test' ? 'Tests the work, with the agent' : step.type === 'agent' ? 'Agent' : 'Script', ' ', step.ref && h('a', { href: `/library/${step.type}s/${step.ref}` }, step.refName ?? step.ref), step.type === 'agent' && ` on ${HARNESS[step.harness || item.harness]}`, step.model && `, ${step.model}`));

export async function automationsView(context) {
  const { page } = context;
  await context.live(() => get('/automations'), (items) => redraw(page, [
    pageHead({ title: 'Automations', lede: items.length ? 'Each one is a list of steps, run by you or on a schedule.' : undefined, actions: [items.length > 0 && linkButton('Examples', '/welcome', { kind: 'plain' }), linkButton('New automation', '/automations/new', { icon: 'plus' })] }),
    items.length ? h('ul', { class: 'rows' }, items.map((item) => h('li', { class: 'row link-row' },
      h('div', null, h('h3', null, h('a', { href: `/automations/${item.id}`, 'data-key': item.id }, item.name)),
        h('p', { class: 'sub' }, item.broken || (Object.keys(item.problems).length ? `Not ready: ${Object.values(item.problems)[0]}` : item.description || item.steps.map(stepTitle).join(', then '))),
        h('p', { class: 'meta' }, h('span', null, item.scheduleText), h('span', null, nextText(item)), item.last && h('span', null, `Last run ${whenInline(item.last.created_at)}`))),
      h('div', { class: 'actions' }, item.active ? stamp(item.active) : item.last && stamp(item.last), !item.broken && cloneButton(item), item.active ? cancelButton(item.active) : !item.broken && runNow(item)))))
      : emptyState('No automations yet', 'Start with an example you can change, or build your own from a script or an agent.', linkButton('See examples', '/welcome'), linkButton('Start from scratch', '/automations/new', { kind: 'plain' })),
  ]));
}

const HISTORY = { results: 'found something', review: 'needed review', nothing: 'nothing to report', unknown: 'finished', failed: 'failed' };
function historyChart({ runs, count, succeeded, useful, medianSeconds, credits, premiumRequests, dollars }) {
  const longest = Math.max(...runs.map((run) => run.seconds), 1);
  const kinds = new Set(runs.map((run) => (run.status === 'failed' ? 'failed' : run.outcome || 'unknown')));
  const per = (total) => Math.round((total / count) * 100) / 100;
  return [
    h('dl', { class: 'figures' },
      h('div', null, h('dt', null, 'Found something'), h('dd', null, `${useful} of ${count}`)),
      h('div', null, h('dt', null, 'Finished without failing'), h('dd', null, `${Math.round((succeeded / count) * 100)}%`)),
      h('div', null, h('dt', null, 'Usual time'), h('dd', null, took(medianSeconds))),
      credits > 0 && h('div', null, h('dt', null, 'AI credits per run'), h('dd', null, per(credits))),
      !credits && premiumRequests > 0 && h('div', null, h('dt', null, 'Premium requests per run'), h('dd', null, per(premiumRequests))),
      dollars > 0 && h('div', null, h('dt', null, 'Cost per run'), h('dd', null, `$${(dollars / count).toFixed(3)}`))),
    h('div', { class: 'history', role: 'group', 'aria-label': `Last ${plural(count, 'run')}, oldest first. Height shows how long each took.` }, runs.map((run) => {
      const kind = run.status === 'failed' ? 'failed' : run.outcome || 'unknown';
      const bar = h('i', { class: kind });
      bar.style.height = `${Math.max(6, (run.seconds / longest) * 100)}%`;
      const label = `${exact(run.at)}: ${HISTORY[kind]}, ${took(run.seconds)}`;
      return h('a', { href: `/runs/${run.id}`, title: `${label}${run.summary ? `\n${run.summary.slice(0, 200)}` : ''}`, 'aria-label': label, 'data-key': `bar-${run.id}` }, bar);
    })),
    h('div', { class: 'key' }, [...kinds].map((kind) => h('span', null, h('i', { class: kind }), HISTORY[kind][0].toUpperCase() + HISTORY[kind].slice(1))), h('span', { class: 'quiet' }, 'Taller bars took longer')),
  ];
}

export async function automationView(context, id) {
  const { page } = context;
  let refresh = async () => {};
  const again = () => refresh();
  refresh = await context.live(() => get(`/automations/${id}`), (item) => {
    context.title(item.name);
    const back = { href: '/automations', label: 'Automations' };
    const deleteButton = button('Delete', { icon: 'trash', kind: 'text danger', onclick: async () => {
      if (!(await confirmBox({ title: `Delete “${item.name}”?`, message: 'Its schedule is removed too. Past runs stay in Runs, and the agents and scripts it used stay in your library.', action: 'Delete', danger: true }))) return;
      await remove(`/automations/${id}`);
      toast('Deleted.');
      await go('/automations');
    } });
    if (item.broken) { redraw(page, [pageHead({ title: item.name, back, lede: item.broken }), h('p', null, 'Fix the file in ', h('code', null, `${state.settings?.workspace}/automations`), ', or delete the automation.'), h('div', { class: 'actions section' }, deleteButton)]); return; }
    const problems = Object.values(item.problems);
    const canSchedule = item.schedule.type !== 'manual';
    redraw(page, [
      pageHead({ title: item.name, lede: item.description, back, actions: [cloneButton(item, 'plain'), linkButton('Edit', `/automations/${id}/edit`, { icon: 'edit', kind: 'plain' }), item.active ? linkButton('See running', `/runs/${item.active.id}`, { icon: 'eye' }) : runNow(item, '')] }),
      problems.length > 0 && h('div', { class: 'notice' }, h('div', null, h('b', null, 'Not ready to run. '), problems.join(' ')), linkButton('Fix', `/automations/${id}/edit`)),
      item.emptyRunNotice > 0 && item.emptyStreak >= item.emptyRunNotice && h('div', { class: 'notice' }, h('div', null, h('b', null, `The last ${item.emptyStreak} runs found nothing. `), 'Consider changing what it looks for, running it less often, or pausing it.')),
      item.insights.count > 0 && section('Is it worth running?', `Last ${plural(item.insights.count, 'finished run')}`, historyChart(item.insights)),
      h('div', { class: 'split' },
        section('Runs', h('a', { href: `/runs?automation=${id}` }, 'All runs'), item.runs.length ? h('ul', { class: 'rows' }, item.runs.map((run) => h('li', { class: 'row link-row' }, h('div', null, h('p', null, h('a', { href: `/runs/${run.id}`, 'data-key': run.id }, run.error || run.summary || (progressText(run) || 'Run'))), h('p', { class: 'meta' }, h('span', null, when(run.created_at)), h('span', null, TRIGGERS[run.trigger]))), stamp(run)))) : h('p', { class: 'empty quiet' }, 'It hasn’t run yet.')),
        h('div', null,
          section('Schedule', null, h('div', { class: 'field' },
            h('h3', null, item.scheduleText), canSchedule && h('p', { class: 'quiet' }, item.scheduleOn ? (item.skipNext ? ['The run at ', whenInline(item.next[0]), ' will be skipped. Then: ', when(item.next[1])] : ['Next: ', when(item.next[0])]) : 'The schedule is off.'),
            h('div', { class: 'actions field' }, canSchedule ? scheduleButton(item, again) : linkButton('Add a schedule', `/automations/${id}/edit`, { kind: 'plain' }), item.scheduleOn && skipNextButton(item, again)))),
          section('Steps', null, h('ol', { class: 'thread field' }, item.steps.map((step, index) => stepLine(step, index + 1, item))), item.notify && h('p', { class: 'quiet small' }, `Then the result is emailed to ${item.notify.to}${EMAILED[item.notify.when]}.`)),
          section('More', null, h('div', { class: 'actions field' }, item.stateSaved && button('Forget what it has seen', { icon: 'refresh', kind: 'text', onclick: async () => { if (await confirmBox({ title: 'Forget what it has seen?', message: 'It starts fresh, so items or ideas you already got may come back once.', action: 'Forget' })) { await post(`/automations/${id}/forget`); toast('Forgotten.'); await again(); } } }), deleteButton)))),
    ]);
  });
}
