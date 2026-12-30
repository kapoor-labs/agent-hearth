import { get, post, put } from '../api.js';
import { go } from '../app.js';
import { state } from '../state.js';
import { h, icon, redraw } from '../dom.js';
import { area, button, check, choose, confirmBox, field, HARNESS, input, pageHead, pills, section, showErrors, suggest, toast, when } from '../ui.js';
import { createInDialog } from './library.js';
import { describeSchedule, INTERVALS, nextRuns, scheduleProblem } from '../schedule.js';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const REPEAT = [['manual', 'Only when I start it'], ['interval', 'Every few minutes or hours'], ['hourly', 'Hourly'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
const FRESH = { manual: {}, interval: { minutes: 60 }, hourly: { minute: 0 }, daily: { time: '08:00' }, weekly: { days: [1, 2, 3, 4, 5], time: '08:00' }, monthly: { day: 1, time: '08:00' } };
const every = (minutes) => (minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`);
const newStep = (type) => ({ name: '', type, ref: '', ...(type === 'agent' ? { prompt: '', harness: '', model: '' } : { inputs: {} }), timeoutMinutes: 15, onFailure: 'stop', retries: 1 });
const blank = () => ({ name: '', description: '', harness: state.settings?.defaultHarness ?? 'copilot', folder: '', steps: [], schedule: { type: 'manual' }, scheduleOn: false, overlap: 'skip', timeoutMinutes: 60, limits: { credits: 0, dollars: 0 }, emptyRunNotice: 3, notify: null });
const KEEP = Object.keys(blank());
const number = (value, onchange, props) => input(value || '', (next) => onchange(Number(next) || 0), { type: 'number', inputmode: 'decimal', min: 0, class: 'short', ...props });

export async function automationEditor(context, id) {
  const { page } = context;
  const [saved, agents, scripts, { connections }, harnesses] = await Promise.all([id ? get(`/automations/${id}`) : null, get('/agents'), get('/scripts'), get('/connections'), get('/harnesses')]);
  if (saved?.broken) { await go(`/automations/${id}`, { replace: true }); return; }
  const library = { agent: agents, script: scripts };
  const draft = saved ? Object.fromEntries(KEEP.map((key) => [key, structuredClone(saved[key])])) : blank();
  let last = JSON.stringify(draft);
  let problems = saved?.problems ?? {};
  const dirty = () => JSON.stringify(draft) !== last;
  const status = h('span', { class: 'state', role: 'status' });
  const changed = () => { status.textContent = dirty() ? 'Unsaved changes' : ''; };
  context.guard(dirty);
  context.title(saved ? `Edit ${saved.name}` : 'New automation');
  const set = (key) => (value) => { draft[key] = value; changed(); };

  const basics = h('div', { class: 'form' });
  const steps = h('div', { class: 'form' });
  const schedule = h('div', { class: 'form' });
  const email = h('div', { class: 'form' });
  const options = h('div', { class: 'form' });

  redraw(basics, [
    field({ label: 'Name', name: 'name', control: input(draft.name, set('name'), { maxlength: 80 }) }),
    field({ label: 'Description', name: 'description', optional: true, control: input(draft.description, set('description')) }),
    h('fieldset', null, h('legend', { class: 'legend' }, 'Agents run on'), pills('Agents run on', draft.harness, Object.entries(HARNESS), (value) => { set('harness')(value); drawSteps(); drawOptions(); }),
      harnesses.some((entry) => !entry.installed) && h('p', { class: 'help quiet small field' }, harnesses.filter((entry) => !entry.installed).map((entry) => entry.label).join(' and '), ' isn’t installed on this computer. ', h('a', { href: '/settings', target: '_blank' }, 'See how to set it up'))),
  ]);

  function stepCard(step, index) {
    const key = `steps.${index}`;
    const item = library[step.type].find((entry) => entry.id === step.ref);
    const edit = (name) => (value) => { step[name] = value; changed(); };
    const move = (by) => () => {
      draft.steps.splice(index, 1);
      draft.steps.splice(index + by, 0, step);
      changed(); drawSteps();
      steps.querySelector(`[data-key="${by < 0 ? 'up' : 'down'}-${index + by}"]:not([disabled])`)?.focus();
    };
    const title = step.name || item?.name || (step.type === 'agent' ? 'Agent step' : 'Script step');
    const heading = h('h3', null, title);
    const run = step.harness || draft.harness;
    const { control: model, list } = suggest(step.model, harnesses.find((entry) => entry.id === run)?.models ?? [], edit('model'), { placeholder: item?.models?.[run] || state.settings?.defaultModels[run] || 'Its usual model' });
    return h('li', null, h('span', { class: 'knot', 'aria-hidden': 'true' }, index + 1), h('div', { class: 'step-card' },
      h('div', { class: 'step-top' }, icon(step.type), heading,
        button(`Move step ${index + 1} up`, { icon: 'up', kind: 'text icon-only', key: `up-${index}`, disabled: index === 0, onclick: move(-1) }), button(`Move step ${index + 1} down`, { icon: 'down', kind: 'text icon-only', key: `down-${index}`, disabled: index === draft.steps.length - 1, onclick: move(1) }),
        button(`Remove step ${index + 1}`, { icon: 'trash', kind: 'text icon-only', key: `remove-${index}`, onclick: async () => {
          if ((step.prompt || step.ref) && !(await confirmBox({ title: `Remove “${title}”?`, message: `The ${step.type} stays in your library.`, action: 'Remove' }))) return;
          draft.steps.splice(index, 1); changed(); drawSteps();
        } })),
      field({ label: step.type === 'agent' ? 'Agent' : 'Script', name: `${key}.ref`, help: item?.description, control: choose(step.ref, [['', `Choose ${step.type === 'agent' ? 'an agent' : 'a script'}`], ...(step.ref && !item ? [[step.ref, `${step.ref} (missing)`]] : []), ...library[step.type].map((entry) => [entry.id, entry.name]), ['+', `Create a new ${step.type}…`]], async (value) => {
        if (value === '+') {
          drawSteps();
          const made = await createInDialog(`${step.type}s`);
          if (!made) return;
          library[step.type].push(made);
          value = made.id;
        }
        step.ref = value; changed(); drawSteps();
        steps.querySelector(`[data-key="ref-${index}"]`)?.focus();
      }, { 'data-key': `ref-${index}` }) }),
      item && h('p', { class: 'help small' }, h('a', { href: `/library/${step.type}s/${item.id}`, target: '_blank' }, `Open this ${step.type} in a new tab`)),
      step.type === 'agent' ? field({ label: 'What should it do?', name: `${key}.prompt`, control: area(step.prompt, edit('prompt')), help: index ? 'It gets the result and files of the step before.' : 'Say what you want back. For example: “Summarise what changed in this folder since yesterday”.' })
        : (item?.inputs ?? []).map((entry) => field({ label: entry.label || entry.name, name: `${key}.inputs.${entry.name}`, optional: !entry.required, control: input(step.inputs[entry.name] ?? '', (value) => { step.inputs[entry.name] = value; changed(); }, { placeholder: entry.default }) })),
      h('details', { 'data-key': `more-${index}` }, h('summary', null, 'More options'),
        field({ label: 'Step name', optional: true, control: input(step.name, (value) => { edit('name')(value); heading.textContent = value || item?.name || title; }, { placeholder: item?.name }) }),
        step.type === 'agent' && h('div', { class: 'pair' }, field({ label: 'Run on', control: choose(step.harness, [['', `Same as the automation (${HARNESS[draft.harness]})`], ...Object.entries(HARNESS)], (value) => { edit('harness')(value); drawSteps(); }, { 'data-key': `harness-${index}` }) }), h('div', null, field({ label: 'Model', optional: true, control: model }), list)),
        h('div', { class: 'pair' }, field({ label: 'Stop it after (minutes)', name: `${key}.timeoutMinutes`, control: number(step.timeoutMinutes, edit('timeoutMinutes'), { min: 1, max: 1440 }) }),
          field({ label: 'If it fails', control: choose(step.onFailure, [['stop', 'Stop the run'], ['retry', 'Try again, then stop'], ['continue', 'Carry on with the next step']], (value) => { edit('onFailure')(value); drawSteps(); }, { 'data-key': `fail-${index}` }) }),
          step.onFailure === 'retry' && field({ label: 'Extra tries', control: number(step.retries, edit('retries'), { min: 1, max: 5 }) }))))); 
  }
  function drawSteps() {
    const add = (type) => () => { draft.steps.push(newStep(type)); changed(); drawSteps(); steps.querySelector(`[data-key="ref-${draft.steps.length - 1}"]`).focus(); };
    redraw(steps, [
      h('p', { class: 'help quiet field' }, 'Steps run in order. Each one gets what the step before it saved.'),
      draft.steps.length > 0 && h('ol', { class: 'thread field' }, draft.steps.map(stepCard)),
      h('div', { class: 'field', 'data-field': 'steps' }, h('div', { class: 'actions' }, button('Add agent step', { icon: 'agent', kind: 'plain', onclick: add('agent') }), button('Add script step', { icon: 'script', kind: 'plain', onclick: add('script') }))),
    ]);
  }

  function drawSchedule() {
    const plan = draft.schedule;
    const preview = h('div', { class: 'next-runs', role: 'status' });
    const drawPreview = () => {
      const problem = scheduleProblem(plan);
      if (plan.type === 'manual') { preview.hidden = true; return; }
      preview.hidden = false;
      const next = problem ? [] : nextRuns(plan, 3);
      redraw(preview, problem ? h('p', { class: 'quiet' }, problem) : [h('b', null, describeSchedule(plan)), h('p', { class: 'quiet' }, `Next: ${next.map(when).join('; ')}`)]);
    };
    const edit = (key) => (value) => { plan[key] = value; changed(); drawPreview(); };
    const time = () => field({ label: 'At', control: input(plan.time, edit('time'), { type: 'time', class: 'short' }) });
    redraw(schedule, [
      h('div', { class: 'field', 'data-field': 'schedule' }, pills('How often', plan.type, REPEAT, (type) => {
        draft.schedule = { type, ...structuredClone(FRESH[type]), ...(plan.time && FRESH[type].time ? { time: plan.time } : {}) };
        draft.scheduleOn = type !== 'manual' && (plan.type === 'manual' || draft.scheduleOn);
        changed(); drawSchedule();
      })),
      plan.type === 'interval' && field({ label: 'Every', control: choose(String(plan.minutes), INTERVALS.map((minutes) => [String(minutes), every(minutes)]), (value) => edit('minutes')(Number(value))) }),
      plan.type === 'hourly' && field({ label: 'Minutes past the hour', control: input(plan.minute, (value) => edit('minute')(Number(value)), { type: 'number', min: 0, max: 59, class: 'short' }) }),
      plan.type === 'weekly' && h('fieldset', null, h('legend', { class: 'legend' }, 'On'), h('div', { class: 'days' }, DAYS.map(([day, label]) => h('label', { class: 'pill' }, h('input', { type: 'checkbox', checked: plan.days.includes(day), onchange: (event) => edit('days')(event.target.checked ? [...plan.days, day].sort() : plan.days.filter((other) => other !== day)) }), h('span', null, label))))),
      plan.type === 'monthly' && field({ label: 'Day of the month', control: number(plan.day, edit('day'), { min: 1, max: 31 }), help: plan.day > 28 ? 'Months without this day are skipped.' : undefined }),
      ['daily', 'weekly', 'monthly'].includes(plan.type) && time(),
      preview,
      plan.type !== 'manual' && h('div', { class: 'field' }, check('Schedule is on', 'It runs while you are signed in to this computer, even when Hearth is closed. If the computer is asleep, it runs after it wakes up.', draft.scheduleOn, set('scheduleOn'))),
    ]);
    drawPreview();
  }

  function drawEmail() {
    const mail = connections.filter((entry) => entry.type === 'smtp');
    const { notify } = draft;
    const edit = (key) => (value) => { notify[key] = value; changed(); };
    const to = notify && suggest(notify.to, state.settings?.approvedRecipients ?? [], edit('to'), { type: 'email' });
    redraw(email, mail.length || notify ? [
      h('div', { class: 'field' }, check('Email me the result', '', Boolean(notify), (on) => { draft.notify = on ? { connection: mail[0]?.id ?? '', to: state.settings?.approvedRecipients[0] ?? '', when: 'useful' } : null; changed(); drawEmail(); }, { 'data-key': 'email' })),
      notify && [
        h('div', { class: 'pair' }, field({ label: 'Send from', name: 'notify.connection', control: choose(notify.connection, [...(mail.some((entry) => entry.id === notify.connection) ? [] : [[notify.connection, 'Choose an email connection']]), ...mail.map((entry) => [entry.id, `${entry.name} (${entry.from})`])], edit('connection')) }), h('div', null, field({ label: 'Send to', name: 'notify.to', control: to.control }), to.list)),
        h('fieldset', null, h('legend', { class: 'legend' }, 'When'), pills('When to email', notify.when, [['useful', 'When it finds something, needs review or fails'], ['problem', 'Only when it needs review or fails'], ['always', 'After every run']], edit('when')))],
    ] : h('p', { class: 'field quiet' }, 'Add an email connection to get results by email. ', h('a', { href: '/connections/new?type=smtp', target: '_blank' }, 'Add one in a new tab')));
  }

  function drawOptions() {
    const uses = new Set(draft.steps.filter((step) => step.type === 'agent').map((step) => step.harness || draft.harness).concat(draft.harness));
    redraw(options, h('details', { 'data-key': 'options' }, h('summary', null, 'Folder, limits and other options'),
      field({ label: 'Folder to work in', name: 'folder', optional: true, control: input(draft.folder, set('folder'), { spellcheck: 'false', placeholder: 'A new, empty folder for each run' }), help: 'A full path, such as a project. Agents can read it, and change it if you allow that.' }),
      h('fieldset', null, h('legend', { class: 'legend' }, 'If the last run is still going'), pills('If the last run is still going', draft.overlap, [['skip', 'Skip the new one'], ['queue', 'Wait, then run']], set('overlap'))),
      h('div', { class: 'pair' },
        field({ label: 'Stop the whole run after (minutes)', name: 'timeoutMinutes', control: number(draft.timeoutMinutes, set('timeoutMinutes'), { min: 1, max: 1440 }) }),
        field({ label: 'Tell me after this many empty runs', control: number(draft.emptyRunNotice, set('emptyRunNotice'), { value: String(draft.emptyRunNotice) }), help: 'It shows on Today, so you can stop what isn’t useful. 0 turns this off.' }),
        uses.has('copilot') && field({ label: 'Copilot credit limit per run', optional: true, control: number(draft.limits.credits, (value) => { draft.limits.credits = value; changed(); }), help: 'The run stops when it passes this.' }),
        uses.has('claude') && field({ label: 'Claude cost limit per run ($)', optional: true, control: number(draft.limits.dollars, (value) => { draft.limits.dollars = value; changed(); }, { step: '0.1' }) }))));
  }

  async function save(run) {
    const to = draft.notify?.to.trim().toLowerCase();
    if (to?.includes('@') && !state.settings.approvedRecipients.includes(to)) {
      if (!(await confirmBox({ title: `Let Hearth email ${to}?`, message: 'It is added to your approved recipients. Automations can only email addresses on that list.', action: 'Allow' }))) return;
      state.settings = await put('/settings', { approvedRecipients: [...state.settings.approvedRecipients, to] });
    }
    let next;
    try { next = id ? await put(`/automations/${id}`, draft) : await post('/automations', draft); } catch (error) {
      if (Object.keys(error.fields ?? {}).length) { showErrors(page, error.fields); return; }
      throw error;
    }
    last = JSON.stringify(draft);
    const missing = Object.keys(next.problems).length > 0;
    if (missing) {
      toast(next.pausedBecauseIncomplete ? 'Saved with the schedule off, because something is missing.' : 'Saved, but it can’t run yet.', 'alert');
      if (!id) { await go(`/automations/${next.id}/edit`, { replace: true, force: true }); return; }
      draft.scheduleOn = next.scheduleOn;
      last = JSON.stringify(draft);
      drawSchedule(); changed();
      showErrors(page, next.problems);
      return;
    }
    if (run) { const { runId } = await post(`/automations/${next.id}/run`); await go(`/runs/${runId}`, { force: true }); return; }
    toast(next.scheduleOn ? `Saved. Next run: ${when(next.next[0])}` : 'Saved.');
    await go(`/automations/${next.id}`, { force: true });
  }

  drawSteps(); drawSchedule(); drawEmail(); drawOptions();
  redraw(page, [
    pageHead({ title: saved ? `Edit ${saved.name}` : 'New automation', back: saved ? { href: `/automations/${id}`, label: saved.name } : { href: '/automations', label: 'Automations' } }),
    basics, section('Steps', null, steps), section('Schedule', null, schedule), section('Email', null, email), section('Options', null, options),
    h('div', { class: 'save-bar' }, status, button('Save and run', { icon: 'play', kind: 'plain', onclick: () => save(true) }), button('Save', { icon: 'check', onclick: () => save(false) })),
  ]);
  if (saved && Object.keys(problems).length) showErrors(page, problems, { focus: false });
}
