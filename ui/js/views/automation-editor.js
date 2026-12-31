import { get, post, put } from '../api.js';
import { go } from '../app.js';
import { state } from '../state.js';
import { h, icon, redraw } from '../dom.js';
import { folderField } from '../folder.js';
import { area, button, check, choose, confirmBox, field, HARNESS, input, modelsOf, pageHead, pills, section, showErrors, suggest, toast, when } from '../ui.js';
import { eachStep } from '../plan.js';
import { createInDialog } from './library.js';
import { setupPanel, startAutomation } from './start.js';
import { describeSchedule, INTERVALS, nextRuns, scheduleProblem } from '../schedule.js';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const REPEAT = [['manual', 'Only when I start it'], ['interval', 'Every few minutes or hours'], ['hourly', 'Hourly'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
const FRESH = { manual: {}, interval: { minutes: 60 }, hourly: { minute: 0 }, daily: { time: '08:00' }, weekly: { days: [1, 2, 3, 4, 5], time: '08:00' }, monthly: { day: 1, time: '08:00' } };
const every = (minutes) => (minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`);
const newStep = (type) => ({ name: '', type, ref: '', ...(type === 'agent' ? { prompt: '', harness: '', model: '' } : { inputs: {} }), timeoutMinutes: 15, onFailure: 'stop', retries: 1 });
const newRepeat = () => ({ name: '', type: 'repeat', max: 15, steps: [newStep('agent'), newStep('agent')] });
const blank = () => ({ name: '', description: '', harness: state.settings?.defaultHarness ?? 'copilot', folder: '', ask: { folder: false, requirements: false }, projectSetup: true, separateCopy: false, pullRequest: false, setupCommand: '', steps: [], schedule: { type: 'manual' }, scheduleOn: false, overlap: 'skip', timeoutMinutes: 60, limits: { credits: 0, dollars: 0 }, emptyRunNotice: 3, notify: null });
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

  // `list` is the main list of steps or the ones inside a repeat. `path` is where the step sits in the draft.
  function stepTools(step, list, index, path, { title, question }) {
    const move = (by) => () => {
      list.splice(index, 1);
      list.splice(index + by, 0, step);
      if (list !== draft.steps) delete list.at(-1).role;
      changed(); drawSteps();
      const next = [...path.split('.').slice(0, -1), index + by].join('.');
      steps.querySelector(`[data-key="${by < 0 ? 'up' : 'down'}-${next}"]:not([disabled])`)?.focus();
    };
    return [
      button(`Move “${title}” up`, { icon: 'up', kind: 'text icon-only', key: `up-${path}`, disabled: index === 0, onclick: move(-1) }), button(`Move “${title}” down`, { icon: 'down', kind: 'text icon-only', key: `down-${path}`, disabled: index === list.length - 1, onclick: move(1) }),
      button(`Remove “${title}”`, { icon: 'trash', kind: 'text icon-only', key: `remove-${path}`, onclick: async () => {
        if (question && !(await confirmBox({ title: `Remove “${title}”?`, message: question, action: 'Remove' }))) return;
        list.splice(index, 1); if (list !== draft.steps && list.length) delete list.at(-1).role; changed(); drawSteps(); drawOptions();
      } })];
  }
  const addButtons = (list, path = '') => {
    const tester = list.findIndex((step) => step.role === 'test');
    const add = (made, place = tester < 0 ? list.length : tester) => () => { list.splice(place, 0, made()); changed(); drawSteps(); drawOptions(); const at = `${path}${place}`; steps.querySelector(`[data-key="ref-${at}"], [data-key="ref-${at}.0"]`)?.focus(); };
    return h('div', { class: 'actions' }, button('Add agent step', { icon: 'agent', kind: 'plain', key: `add-agent-${path}`, onclick: add(() => newStep('agent')) }), button('Add script step', { icon: 'script', kind: 'plain', key: `add-script-${path}`, onclick: add(() => newStep('script')) }),
      path && tester < 0 && list.length > 1 && button('Add a tester', { icon: 'check', kind: 'plain', key: `add-tester-${path}`, title: 'An agent that tests the work before the review', onclick: add(() => ({ ...newStep('agent'), role: 'test' }), list.length - 1) }),
      !path && button('Add a repeat', { icon: 'refresh', kind: 'plain', title: 'Work and review, again and again until it is approved', onclick: add(newRepeat) }));
  };

  function repeatCard(step, index) {
    const key = `steps.${index}`;
    const title = step.name || 'Repeat until approved';
    const heading = h('h3', null, title);
    return h('li', null, h('span', { class: 'knot', 'aria-hidden': 'true' }, index + 1), h('div', { class: 'step-card repeat' },
      h('div', { class: 'step-top' }, icon('refresh'), heading, stepTools(step, draft.steps, index, `${index}`, { title, question: step.steps.some((inner) => inner.ref || inner.prompt) && 'The steps inside it are removed too. The agents and scripts stay in your library.' })),
      h('p', { class: 'help quiet' }, 'These steps run in order, then start again. It ends when the last one approves the work, or after the most rounds you allow. With a tester, the tests have to pass too.'),
      h('ol', { class: 'thread inner field' }, step.steps.map((inner, at) => stepCard(inner, at, { list: step.steps, path: `${index}.${at}`, key: `${key}.steps.${at}`, repeat: step }))),
      h('div', { class: 'field', 'data-field': `${key}.steps` }, addButtons(step.steps, `${index}.`)),
      h('div', { class: 'pair' }, field({ label: 'Most rounds', name: `${key}.max`, control: number(step.max, (value) => { step.max = value; changed(); }, { min: 1, max: 15 }), help: 'Up to 15. It also stops early if two rounds in a row change nothing.' }),
        field({ label: 'Name', optional: true, control: input(step.name, (value) => { step.name = value; heading.textContent = value || 'Repeat until approved'; changed(); }, { placeholder: 'Repeat until approved' }) }))));
  }

  function promptHelp(index, repeat, tests) {
    if (tests) return 'Say what to test. It gets the plan, the report and the changes, tests them on its own, and its results go to the reviewer.';
    if (!repeat) return index ? 'It gets the result and files of the step before.' : 'Say what you want back. For example: “Summarise what changed in this folder since yesterday”.';
    return index === repeat.steps.length - 1 ? 'Say what to check. It gets the plan, the report and the changes, and decides whether the work is approved.' : 'It gets the result of the step before the repeat, and from round 2 on, what the reviewer said.';
  }
  const failChoices = (repeat, reviews) => (!repeat ? [['stop', 'Stop the run'], ['retry', 'Try again, then stop'], ['continue', 'Carry on with the next step']]
    : reviews ? [['stop', 'Try once more, then stop the run'], ['retry', 'Try more times, then stop the run']] : [['stop', 'Let the reviewer decide'], ['retry', 'Try again, then let the reviewer decide']]);

  function stepCard(step, index, { list = draft.steps, path = `${index}`, key = `steps.${index}`, repeat = null } = {}) {
    if (step.type === 'repeat') return repeatCard(step, index);
    const item = library[step.type].find((entry) => entry.id === step.ref);
    const edit = (name) => (value) => { step[name] = value; changed(); };
    const reviews = Boolean(repeat) && index === list.length - 1;
    const tests = Boolean(repeat) && !reviews && step.role === 'test';
    const title = step.name || item?.name || (step.type === 'agent' ? 'Agent step' : 'Script step');
    const heading = h('h3', null, title);
    const run = step.harness || draft.harness;
    const { control: model, list: models } = suggest(step.model, modelsOf(harnesses.find((entry) => entry.id === run)), edit('model'), { placeholder: item?.models?.[run] || state.settings?.defaultModels[run] || 'Its usual model' });
    return h('li', null, h('span', { class: 'knot', 'aria-hidden': 'true' }, repeat ? 'abcdefghij'[index] : index + 1), h('div', { class: 'step-card' },
      h('div', { class: 'step-top' }, icon(step.type), heading, stepTools(step, list, index, path, { title, question: (step.prompt || step.ref) && `The ${step.type} stays in your library.` })),
      reviews && h('p', { class: 'role small' }, icon('eye'), 'Reviews the work and decides when it is done'),
      tests && h('p', { class: 'role small' }, icon('check'), 'Tests the work on its own, before the review'),
      field({ label: step.type === 'agent' ? 'Agent' : 'Script', name: `${key}.ref`, help: item?.description, control: choose(step.ref, [['', `Choose ${step.type === 'agent' ? 'an agent' : 'a script'}`], ...(step.ref && !item ? [[step.ref, `${step.ref} (missing)`]] : []), ...library[step.type].map((entry) => [entry.id, entry.name]), ['+', `Create a new ${step.type}…`]], async (value) => {
        if (value === '+') {
          drawSteps();
          const made = await createInDialog(`${step.type}s`);
          if (!made) return;
          library[step.type].push(made);
          value = made.id;
        }
        step.ref = value; changed(); drawSteps();
        steps.querySelector(`[data-key="ref-${path}"]`)?.focus();
      }, { 'data-key': `ref-${path}` }) }),
      item && h('p', { class: 'help small' }, h('a', { href: `/library/${step.type}s/${item.id}`, target: '_blank' }, `Open this ${step.type} in a new tab`)),
      step.type === 'agent' ? field({ label: reviews ? 'What should it check?' : tests ? 'What should it test?' : 'What should it do?', name: `${key}.prompt`, control: area(step.prompt, edit('prompt')), help: promptHelp(index, repeat, tests) })
        : (item?.inputs ?? []).map((entry) => field({ label: entry.label || entry.name, name: `${key}.inputs.${entry.name}`, optional: !entry.required, control: input(step.inputs[entry.name] ?? '', (value) => { step.inputs[entry.name] = value; changed(); }, { placeholder: entry.default }) })),
      h('details', { 'data-key': `more-${path}` }, h('summary', null, 'More options'),
        field({ label: 'Step name', optional: true, control: input(step.name, (value) => { edit('name')(value); heading.textContent = value || item?.name || title; }, { placeholder: item?.name }) }),
        step.type === 'agent' && h('div', { class: 'pair' }, field({ label: 'Run on', control: choose(step.harness, [['', `Same as the automation (${HARNESS[draft.harness]})`], ...Object.entries(HARNESS)], (value) => { edit('harness')(value); drawSteps(); drawOptions(); }, { 'data-key': `harness-${path}` }) }), h('div', null, field({ label: 'Model', optional: true, control: model }), models)),
        h('div', { class: 'pair' }, field({ label: 'Stop it after (minutes)', name: `${key}.timeoutMinutes`, control: number(step.timeoutMinutes, edit('timeoutMinutes'), { min: 1, max: 1440 }) }),
          field({ label: 'If it fails', control: choose(step.onFailure, failChoices(repeat, reviews), (value) => { edit('onFailure')(value); drawSteps(); }, { 'data-key': `fail-${path}` }) }),
          step.onFailure === 'retry' && field({ label: 'Extra tries', control: number(step.retries, edit('retries'), { min: 1, max: 5 }) })))));
  }
  function drawSteps() {
    redraw(steps, [
      h('p', { class: 'help quiet field' }, 'Steps run in order. Each one gets what the step before it saved.'),
      draft.steps.length > 0 && h('ol', { class: 'thread field' }, draft.steps.map((step, index) => stepCard(step, index))),
      h('div', { class: 'field', 'data-field': 'steps' }, addButtons(draft.steps)),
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
    if (draft.ask.folder || draft.ask.requirements) { redraw(schedule, h('p', { class: 'field quiet' }, 'It asks for details when it starts, so it only runs when you start it. You can change that under Options.')); return; }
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

  const project = setupPanel({ projectSetup: draft.projectSetup });
  function lookAtProject() { project.look(draft.ask.folder || !draft.projectSetup ? '' : draft.folder, draft.separateCopy); }
  const ask = (key, label, help) => check(label, help, draft.ask[key], (on) => {
    draft.ask[key] = on;
    if (on) { draft.schedule = { type: 'manual' }; draft.scheduleOn = false; }
    changed(); drawSchedule(); drawOptions();
  }, { 'data-key': `ask-${key}` });
  function drawOptions() {
    lookAtProject();
    const uses = new Set(eachStep(draft.steps).filter(({ step }) => step.type === 'agent').map(({ step }) => step.harness || draft.harness).concat(draft.harness));
    redraw(options, h('details', { 'data-key': 'options' }, h('summary', null, 'Folder, limits and other options'),
      h('fieldset', null, h('legend', { class: 'legend' }, 'Ask me each time I start it'), ask('folder', 'Which folder to work in', 'For an automation you use on more than one project.'), ask('requirements', 'What should be built', 'Every step gets what you write.')),
      !draft.ask.folder && folderField({ label: 'Folder to work in', name: 'folder', value: draft.folder, empty: 'A new, empty folder for each run', onchange: (value) => { set('folder')(value); lookAtProject(); }, help: 'Such as a project. Agents can read it, and change it if you allow that.' }),
      h('div', { class: 'field' }, check('Work in a separate copy', 'For Git projects. Each run gets a new branch, so your own files and branch stay as they are until you merge it. Changes you haven’t committed aren’t included.', draft.separateCopy, (on) => { set('separateCopy')(on); drawOptions(); }, { 'data-key': 'separate-copy' })),
      draft.separateCopy && h('div', { class: 'field' }, check('Open a pull request when it’s done', 'Hearth pushes the branch to GitHub and opens a pull request with the result as its description. If the work wasn’t approved, it’s a draft. Nothing is merged. Needs GitHub’s command line tool, signed in.', draft.pullRequest, set('pullRequest'), { 'data-key': 'pull-request' })),
      h('div', { class: 'field' }, check('Use the project’s own agent setup', 'Its instructions (such as AGENTS.md), skills and agents. Copilot CLI also adds your personal instructions. Tool servers and hooks stay off until you allow them.', draft.projectSetup, (on) => { set('projectSetup')(on); project.use(on); lookAtProject(); }, { 'data-key': 'project-setup' })),
      !draft.ask.folder && project.box,
      draft.separateCopy && field({ label: 'Set up the copy with', name: 'setupCommand', optional: true, control: input(draft.setupCommand, set('setupCommand'), { spellcheck: 'false', placeholder: 'npm ci' }), help: 'A new copy doesn’t have installed packages or files Git ignores. This command runs in it first, as you.' }),
      h('fieldset', null, h('legend', { class: 'legend' }, 'If the last run is still going'), pills('If the last run is still going', draft.overlap, [['skip', 'Skip the new one'], ['queue', 'Wait, then run']], set('overlap'))),
      h('div', { class: 'pair' },
        field({ label: 'Stop the whole run after (minutes)', name: 'timeoutMinutes', control: number(draft.timeoutMinutes, set('timeoutMinutes'), { min: 1, max: 1440 }) }),
        field({ label: 'Tell me after this many empty runs', control: number(draft.emptyRunNotice, set('emptyRunNotice'), { value: String(draft.emptyRunNotice) }), help: 'It shows on Today, so you can stop what isn’t useful. 0 turns this off.' }),
        uses.has('copilot') && field({ label: 'Copilot credit limit per run', name: 'limits.credits', optional: true, control: number(draft.limits.credits, (value) => { draft.limits.credits = value; changed(); }), help: '30 or more. The run stops when it passes this, and a new round only starts with 30 left. Models on this computer don’t count.' }),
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
    if (run) {
      if (await startAutomation(next, { force: true })) return;
      changed();
      toast('Saved.');
      if (!id) await go(`/automations/${next.id}/edit`, { replace: true, force: true });
      return;
    }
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
