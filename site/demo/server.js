// Stands in for Hearth's own server, so the real screens work on a web page. Nothing leaves the browser
// and nothing is saved: reloading the page starts over.
import { describeSchedule, nextRuns, scheduleProblem } from '../js/schedule.js';
import { eachStep, planSlots } from '../js/plan.js';
import * as seed from './data.js';

const { base, version } = document.documentElement.dataset;
const deepLink = new URLSearchParams(window.location.search).get('to');
if (deepLink?.startsWith('/')) window.history.replaceState(null, '', base + deepLink);

const store = structuredClone({ agents: seed.agents, skills: seed.skills, scripts: seed.scripts, automations: seed.automations, connections: seed.connections, harnesses: seed.harnesses });
let settings = structuredClone({ ...seed.settings, version });
const usual = () => ({ description: '', folder: '', separateCopy: false, projectSetup: false, ask: { folder: false, requirements: false }, setupCommand: '', harness: settings.defaultHarness, overlap: 'skip', timeoutMinutes: 60, limits: { credits: 0, dollars: 0 }, emptyRunNotice: 3, notify: null });
store.automations = store.automations.map((item) => ({ ...usual(), ...item }));
const runs = [];
const skips = new Set();
let nextEvent = 1;
let nextRun = 1;

class DemoError extends Error { constructor(message, fields, status = 400) { super(message); Object.assign(this, { fields, status }); } }
const missing = (message = 'This is no longer here. Reloading the demo starts it over.') => new DemoError(message, undefined, 404);
const slug = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const find = (kind, id) => store[kind].find((item) => item.id === id);
const need = (kind, id) => { const item = find(kind, id); if (!item) throw missing(); return item; };
const iso = (ms) => new Date(ms).toISOString();
const live = (run) => ['queued', 'running'].includes(run.status);

const streams = new Set();
const changed = () => streams.forEach((stream) => stream.dispatchEvent(new Event('change')));

/* Runs */

const stepTitle = (step) => step.name || find(`${step.type}s`, step.ref)?.name || step.ref;

function planStep(automation, { step, round, reviews, idx }, n) {
  const made = (seed.behaviours[`${step.type}/${step.ref}`] ?? (() => seed.unknownBehaviour(step.type)))({ automation, n, round, reviews, first: idx === 0, harness: step.harness || automation.harness });
  const events = made.events ?? (made.output ?? []).map((text, index, all) => [(index + 1) / (all.length + 1), 'output', '', text]);
  return { ...made, events: made.error ? [...events, [0.9, 'error', '', made.error]] : events };
}

/** `n` counts back from the newest past run, or is -1 for a run the visitor starts. */
function newRun({ automation, trigger, at, n, tryout = false, given, id }) {
  const usesAgent = eachStep(automation.steps).some(({ step }) => step.type === 'agent');
  const slots = planSlots(automation);
  const run = {
    id: id ?? (n === -1 ? `demo-new-${nextRun++}` : `demo-${automation.id}-${iso(at).slice(0, 10)}`), automation_id: automation.id, automation_name: automation.name, trigger, status: 'queued', outcome: null, summary: '', error: null,
    created_at: iso(at), started_at: null, finished_at: null, handled_at: null, harness: usesAgent ? automation.harness : null, metrics: {}, usage: {},
    private: { definition: structuredClone(automation), events: [], tryout, slots, diffs: {}, testDiffs: {}, plans: slots.map((slot) => planStep(automation, slot, n)), wake: () => {} },
    steps: slots.filter((slot) => !slot.round).map((slot) => rowOf(automation, slot)),
  };
  if (automation.separateCopy) run.copy = { repo: automation.folder, branch: `hearth/${automation.id}-${run.id}`, base: '4f1c9a7e2b', open: true };
  if (given) run.given = given;
  if (automation.projectSetup) run.setup = { ...project, servers: project.servers.map((server) => server.name) };
  runs.push(run);
  return run;
}

function rowOf(automation, { step, idx, position, round, rounds, reviews, tests }) {
  const harness = step.type === 'agent' ? step.harness || automation.harness : null;
  return {
    idx, position, round, rounds, reviews: Boolean(reviews), tests: Boolean(tests), name: stepTitle(step), type: step.type, status: 'pending', started_at: null, finished_at: null, attempts: 1, error: null, summary: '', metrics: {}, prompt: step.prompt ?? '', files: [], hasLog: false, usage: null,
    harness, model: harness && (step.model || find('agents', step.ref)?.models?.[harness] || settings.defaultModels[harness]),
  };
}

const loopAt = (run, position) => run.loops?.find((loop) => loop.position === position);

/** The step to work on next, or null when its repeat is over. A round's steps appear when the round starts. */
function openStep(run, slot) {
  if (!slot.round) return run.steps.find((step) => step.idx === slot.idx);
  const { definition } = run.private;
  if (!loopAt(run, slot.position)) run.loops = [...(run.loops ?? []), { position: slot.position, name: definition.steps[slot.position].name, max: slot.rounds, rounds: [], ended: null }];
  const loop = loopAt(run, slot.position);
  if (loop.ended) return null;
  if (slot.at === 0) {
    loop.rounds.push({ round: slot.round, verdict: null });
    const rows = run.private.slots.filter((entry) => entry.position === slot.position && entry.round === slot.round).map((entry) => rowOf(definition, entry));
    run.steps = [...run.steps, ...rows].sort((a, b) => a.idx - b.idx);
  }
  return run.steps.find((step) => step.idx === slot.idx);
}

function closeRound(run, slot, step) {
  if (!slot.round) return;
  const loop = loopAt(run, slot.position);
  const round = loop.rounds.at(-1);
  const plan = run.private.plans[slot.idx];
  if (plan.diff && run.copy && step.status === 'succeeded') { run.private.diffs[slot.round] = plan.diff; round.changes = plan.changes; }
  const skipped = step.status === 'skipped';
  if (slot.tests) {
    round.test = skipped ? { result: 'skipped', summary: 'You skipped this step.' } : plan.test ?? { result: 'unclear', summary: plan.summary };
    if (plan.testDiff && run.copy && !skipped) { run.private.testDiffs[slot.round] = plan.testDiff; round.testChanges = plan.testChanges; }
  }
  if (!slot.reviews) return;
  Object.assign(round, { verdict: skipped ? 'skipped' : plan.verdict ?? (slot.round > 1 ? 'approved' : 'changes'), summary: skipped ? '' : plan.summary, checklist: skipped ? undefined : plan.checklist });
  if (round.verdict === 'approved') loop.ended = 'approved';
  else if (slot.round === slot.rounds) loop.ended = 'max';
}

const say = (run, index, at, [, type, title, text]) => run.private.events.push({ id: nextEvent++, step_idx: index, at: iso(at), type, title, text });

function finishStep(run, step, plan, at) {
  const files = { ...(plan.result ? { 'result.md': plan.result } : {}), ...plan.files };
  Object.assign(step, {
    status: plan.error ? 'failed' : 'succeeded', finished_at: iso(at), error: plan.error ?? null, summary: plan.summary ?? '', outcome: plan.outcome, metrics: plan.metrics ?? {}, hasLog: true, contents: files,
    usage: plan.usage ? { ...plan.usage, model: step.model } : null, files: Object.entries(files).map(([name, text]) => ({ name, size: new Blob([text]).size })),
  });
  for (const [key, value] of Object.entries(plan.usage ?? {})) run.usage[key] = (run.usage[key] ?? 0) + value;
  if (plan.outcome && !step.round) Object.assign(run, { outcome: plan.outcome, summary: plan.summary, metrics: plan.metrics ?? {} });
}

const PULLS = 'https://example.com/sam/tidepool/pull';
let nextPull = 12;
const changesIn = (diffs) => {
  const lines = diffs.join('\n').split('\n');
  const count = (pattern) => lines.filter((line) => pattern.test(line)).length;
  return { files: new Set(lines.filter((line) => line.startsWith('diff --git'))).size, added: count(/^\+(?!\+\+ )/), removed: count(/^-(?!-- )/) };
};

function finishRun(run, at, status = 'succeeded', error = null) {
  for (const step of run.steps) {
    if (['pending', 'running'].includes(step.status)) Object.assign(step, { finished_at: step.started_at && iso(at), status: step.status === 'running' ? status : 'not_run' });
  }
  for (const loop of run.loops ?? []) if (loop.rounds.at(-1).verdict === null) loop.rounds.at(-1).verdict = 'stopped';
  const unapproved = run.loops?.find((loop) => loop.ended === 'max');
  if (unapproved) Object.assign(run, { outcome: 'review', summary: `Not approved after ${unapproved.max} rounds, the most allowed. ${run.summary}` });
  if (run.copy) {
    const total = Object.values(run.private.diffs).length;
    run.copy = { ...run.copy, open: false, removed: !total, hasDiff: total > 0, changes: total ? changesIn([run.private.diffs, run.private.testDiffs].flatMap(Object.values)) : null };
    if (total && run.private.definition.pullRequest && status === 'succeeded') run.copy.pull = { url: `${PULLS}/${nextPull++}`, draft: Boolean(unapproved) };
  }
  Object.assign(run, { status, error, finished_at: iso(at), outcome: status === 'succeeded' ? run.outcome ?? 'results' : null });
}

/** Fills in a run that happened before the page was opened. */
function writeHistory(run, n) {
  let at = Date.parse(run.created_at) + 600;
  run.started_at = iso(at);
  for (const slot of run.private.slots) {
    const step = openStep(run, slot);
    if (!step) continue;
    const plan = run.private.plans[slot.idx];
    const length = (plan.past ?? plan.seconds) * (0.8 + ((n * 7) % 5) / 10) * 1000;
    step.started_at = iso(at);
    for (const event of plan.events) say(run, step.idx, at + event[0] * length, event);
    at += length;
    finishStep(run, step, plan, at);
    closeRound(run, slot, step);
    if (plan.error) { finishRun(run, at, 'failed', plan.error); return; }
    if (plan.stop) break;
  }
  finishRun(run, at);
}

const pause = (run, ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  run.private.wake = () => { clearTimeout(timer); resolve(); };
});

async function play(run) {
  await pause(run, 350);
  if (!live(run)) return;
  Object.assign(run, { status: 'running', started_at: iso(Date.now()) });
  for (const slot of run.private.slots) {
    const step = openStep(run, slot);
    if (!step) continue;
    if (step.status === 'skipped') { closeRound(run, slot, step); continue; }
    const plan = run.private.plans[step.idx];
    Object.assign(step, { status: 'running', started_at: iso(Date.now()) });
    changed();
    let passed = 0;
    for (const event of [...plan.events, [1]]) {
      await pause(run, (event[0] - passed) * plan.seconds * 1000);
      passed = event[0];
      if (!live(run)) return;
      if (step.status === 'skipped') break;
      if (event.length > 1) { say(run, step.idx, Date.now(), event); changed(); }
    }
    if (step.status === 'skipped') { closeRound(run, slot, step); continue; }
    finishStep(run, step, plan, Date.now());
    closeRound(run, slot, step);
    if (plan.error) { finishRun(run, Date.now(), 'failed', plan.error); changed(); return; }
    if (plan.stop) break;
  }
  finishRun(run, Date.now());
  changed();
}

function start(automation, tryout = false, given = undefined) {
  const problem = Object.values(tryout ? {} : problemsOf(automation))[0];
  if (problem) throw new DemoError(`It can’t run yet. ${problem}`);
  if (runs.some((run) => run.automation_id === automation.id && live(run))) throw new DemoError('It is already running.');
  const run = newRun({ automation, trigger: 'manual', at: Date.now(), n: -1, tryout, given });
  play(run);
  changed();
  return { runId: run.id };
}

/* Shapes the screens expect */

const publicRun = ({ private: hidden, steps, ...run }) => {
  if (run.status !== 'running') return run;
  const current = steps.find((step) => step.status === 'running');
  return { ...run, stepCount: hidden.definition.steps.length, step: current ? { index: current.position, name: current.name, round: current.round, rounds: current.rounds } : null };
};
const newest = (filter) => runs.filter(filter).sort((a, b) => b.created_at.localeCompare(a.created_at));
const runsOf = (id) => newest((run) => run.automation_id === id);

const asksFirst = (item) => Boolean(item.ask?.folder || item.ask?.requirements);
let project = structuredClone(seed.project);
const inspect = (folder) => (folder?.trim() === project.folder ? project : { problem: `The demo can’t read your computer. Try its own project, ${project.folder}.` });

const folders = new Set(['/', '/Users', settings.home, ...seed.folders]);
const parentOf = (folder) => (folder === '/' ? null : folder.slice(0, folder.lastIndexOf('/')) || '/');
const nameOf = (folder) => folder.split('/').at(-1) || '/';
function listFolders(wanted, nearest) {
  let path = (wanted?.trim() || settings.home).replace(/^~(?=$|\/)/, settings.home).replace(/(?<=.)\/+$/, '');
  while (nearest && !folders.has(path) && path.startsWith('/')) path = parentOf(path);
  if (!folders.has(path)) { const message = 'The demo only has a few made-up folders, and this isn’t one of them.'; throw new DemoError(message, { path: message }); }
  return {
    path, name: nameOf(path), parent: parentOf(path), places: [{ name: 'Home', path: settings.home }],
    folders: [...folders].filter((folder) => parentOf(folder) === path).sort((a, b) => a.localeCompare(b)).map((folder) => ({ name: nameOf(folder), path: folder, git: folder === project.folder })),
  };
}
function createFolder({ parent, name }) {
  const wanted = name.trim();
  const folder = `${parent === '/' ? '' : parent}/${wanted}`;
  const problem = !wanted ? 'Enter a name.' : /^\.|[\\/]/.test(wanted) ? 'This name can’t be used for a folder.' : folders.has(folder) && 'There is already something with this name here.';
  if (problem) throw new DemoError(problem, { name: problem });
  folders.add(folder);
  return listFolders(folder);
}

/** Starts an automation that asks for details, once they are there. */
function startWith(item, { folder = '', requirements = '', setupCommand = '' } = {}) {
  if (!asksFirst(item)) return start(item);
  const fields = {
    ...(item.ask.folder && (folder.trim() ? inspect(folder).problem && { folder: inspect(folder).problem } : { folder: 'Choose the project folder.' })),
    ...(item.ask.requirements && !requirements.trim() && { requirements: 'Say what should be built.' }),
  };
  if (Object.keys(fields).length) throw new DemoError(Object.values(fields)[0], fields);
  return start({ ...item, folder: item.ask.folder ? folder.trim() : item.folder }, false, { folder, requirements, setupCommand });
}

function problemsOf(item) {
  const problems = {};
  if (!item.name) problems.name = 'Give this automation a name.';
  if (!item.steps.length) problems.steps = 'Add at least one step.';
  item.steps.forEach((step, index) => { if (step.type === 'repeat' && step.steps.length < 2) problems[`steps.${index}.steps`] = 'A repeat needs at least two steps: one that works and one that reviews.'; else if (step.type === 'repeat' && step.steps.at(-1).type !== 'agent') problems[`steps.${index}.steps`] = 'The last step has to be an agent, because it decides when the work is done.'; });
  if (asksFirst(item) && item.schedule.type !== 'manual') problems.schedule = 'This automation asks for details when it starts, so it can only be started by hand.';
  if (item.separateCopy && !item.folder && !item.ask?.folder) problems.folder = 'Choose the project to work on.';
  eachStep(item.steps).forEach(({ step, key }) => {
    const used = find(`${step.type}s`, step.ref);
    if (!used) problems[`${key}.ref`] = step.ref ? `“${step.ref}” no longer exists.` : `Choose ${step.type === 'agent' ? 'an agent' : 'a script'}.`;
    if (step.type === 'agent' && !step.prompt?.trim()) problems[`${key}.prompt`] = 'Say what the agent should do.';
    if (step.type !== 'script') return;
    for (const input of used?.inputs ?? []) if (input.required && !step.inputs?.[input.name] && !input.default) problems[`${key}.inputs.${input.name}`] = `${input.label || input.name} is needed.`;
  });
  const schedule = scheduleProblem(item.schedule);
  if (schedule) problems.schedule = schedule;
  if (item.notify) {
    if (find('connections', item.notify.connection)?.type !== 'smtp') problems['notify.connection'] = 'Choose an email connection.';
    if (!settings.approvedRecipients.includes(item.notify.to?.toLowerCase())) problems['notify.to'] = 'Add this address to the approved recipients in Settings first.';
  }
  return problems;
}

const withNames = (step) => (step.type === 'repeat' ? { ...step, steps: step.steps.map(withNames) } : { ...step, refName: find(`${step.type}s`, step.ref)?.name });
function describe(item) {
  const history = runsOf(item.id);
  const done = history.filter((run) => ['succeeded', 'failed'].includes(run.status));
  const streak = done.findIndex((run) => run.outcome !== 'nothing');
  const active = history.find(live);
  const last = history.find((run) => !live(run));
  return {
    ...item, steps: item.steps.map(withNames), scheduleText: describeSchedule(item.schedule), next: item.scheduleOn ? nextRuns(item.schedule, 3) : [], skipNext: skips.has(item.id),
    problems: problemsOf(item), last: last ? publicRun(last) : null, lastFinished: done[0] ? publicRun(done[0]) : null, active: active ? publicRun(active) : null, emptyStreak: streak < 0 ? done.length : streak,
  };
}

function detail(id) {
  const item = need('automations', id);
  const history = runsOf(id);
  const done = history.filter((run) => ['succeeded', 'failed'].includes(run.status)).slice(0, 30).reverse();
  const seconds = (run) => (Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000;
  const sum = (key) => done.reduce((total, run) => total + (run.usage[key] ?? 0), 0);
  return {
    ...describe(item), runs: history.slice(0, 15).map(publicRun), stateSaved: history.length > 0,
    insights: {
      count: done.length, succeeded: done.filter((run) => run.status === 'succeeded').length, useful: done.filter((run) => run.outcome === 'results').length, medianSeconds: done.map(seconds).sort((a, b) => a - b)[Math.floor(done.length / 2)] ?? 0,
      credits: sum('credits'), premiumRequests: 0, dollars: sum('dollars'), runs: done.map((run) => ({ id: run.id, at: run.created_at, status: run.status, outcome: run.outcome, seconds: seconds(run), summary: run.error || run.summary, metrics: run.metrics })),
    },
  };
}

function today() {
  const items = store.automations.map(describe);
  const attention = [];
  for (const { id, name, lastFinished, emptyRunNotice, emptyStreak, scheduleOn, problems } of items) {
    if (lastFinished?.status === 'failed' && !lastFinished.handled_at) attention.push({ type: 'failed', id, name, runId: lastFinished.id, message: lastFinished.error, at: lastFinished.finished_at });
    if (scheduleOn && Object.keys(problems).length) attention.push({ type: 'setup', id, name, message: `Its next run will fail. ${Object.values(problems)[0]}` });
    if (emptyRunNotice && lastFinished && emptyStreak >= emptyRunNotice && !lastFinished.handled_at) attention.push({ type: 'empty', id, name, runId: lastFinished.id, scheduled: scheduleOn, message: `The last ${emptyStreak} runs found nothing.`, at: lastFinished.finished_at });
  }
  const real = (run) => !run.private.tryout;
  for (const run of newest((entry) => real(entry) && entry.outcome === 'review' && !entry.handled_at)) attention.push({ type: 'review', id: run.automation_id, name: run.automation_name, runId: run.id, message: run.summary, at: run.finished_at });
  const week = runs.filter((run) => real(run) && Date.now() - Date.parse(run.created_at) < 7 * 86_400_000 && ['succeeded', 'failed'].includes(run.status));
  return {
    attention, running: newest(live).map(publicRun), recent: newest((run) => real(run) && !live(run)).slice(0, 8).map(publicRun),
    upcoming: items.filter((item) => item.next.length).map(({ id, name, next, skipNext, scheduleText }) => ({ id, name, next: next[0], skipNext, scheduleText })).sort((a, b) => a.next - b.next).slice(0, 6),
    week: { runs: week.length, useful: week.filter((run) => run.outcome === 'results').length, failed: week.filter((run) => run.status === 'failed').length }, automationCount: items.length,
  };
}

/** The words around a match, for results that match only in their text. */
function excerpt(text, wanted) {
  const flat = (text ?? '').replace(/\s+/g, ' ');
  const at = flat.toLowerCase().indexOf(wanted.toLowerCase());
  if (at < 0) return '';
  const start = Math.max(0, at - 60);
  const end = at + wanted.length + 60;
  return `${start ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`;
}

function searchRuns(query) {
  const text = query.get('q')?.toLowerCase();
  const days = Number(query.get('days'));
  const wanted = (key, value) => !query.get(key) || query.get(key) === value;
  const inResult = (run) => run.steps.map((step) => step.contents?.['result.md']).find((result) => result?.toLowerCase().includes(text));
  const found = newest((run) => run.private.tryout === (query.get('tests') === '1') && wanted('automation', run.automation_id) && wanted('status', run.status) && wanted('outcome', run.outcome) && wanted('trigger', run.trigger)
    && (!query.get('harness') || run.steps.some((step) => step.harness === query.get('harness'))) && (!days || Date.now() - Date.parse(run.created_at) < days * 86_400_000)
    && (!text || [run.automation_name, run.summary, run.error].some((value) => value?.toLowerCase().includes(text)) || inResult(run)));
  const offset = Number(query.get('offset')) || 0;
  const withFound = (run) => {
    if (!text || [run.automation_name, run.summary, run.error].some((value) => value?.toLowerCase().includes(text))) return run;
    return { ...run, found: excerpt(inResult(run), text) };
  };
  const names = new Map(runs.filter((run) => !run.private.tryout).map((run) => [run.automation_id, run.automation_name]));
  return { total: found.length, runs: found.slice(offset, offset + 40).map(publicRun).map(withFound), automations: [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)) };
}

/** The last step that wrote something speaks for the run, as in the app. */
const resultOf = (run) => (live(run) ? '' : run.steps.findLast((step) => step.status === 'succeeded' && step.contents?.['result.md'])?.contents['result.md'] ?? '');

function runDetail(run) {
  const { definition, tryout } = run.private;
  return {
    ...publicRun(run), tryout, ask: definition.ask, overlap: definition.overlap, plannedSteps: definition.steps.map((step) => ({ name: step.type === 'repeat' ? step.name || 'Repeat until approved' : stepTitle(step), type: step.type, max: step.max })), folder: `${settings.dataFolder}/runs/${run.id}`,
    automationExists: Boolean(find('automations', run.automation_id)), result: resultOf(run), steps: run.steps.map(({ contents, ...step }) => step),
    continueFrom: null, continued: null,
  };
}

function usesOf(kind, id) {
  if (kind === 'skills') return store.agents.filter((agent) => agent.skills.includes(id)).map((agent) => ({ kind: 'agents', id: agent.id, name: agent.name }));
  return store.automations.filter((item) => eachStep(item.steps).some(({ step }) => `${step.type}s` === kind && step.ref === id)).map((item) => ({ kind: 'automations', id: item.id, name: item.name }));
}
const describeItem = (kind, item) => ({ ...item, usedBy: usesOf(kind, item.id), folder: `${settings.workspace}/${kind}` });
const describeConnection = (item) => ({
  ...item, usedBy: [
    ...['agents', 'scripts'].flatMap((kind) => store[kind].filter((entry) => entry.connections.includes(item.id)).map(({ id, name }) => ({ kind, id, name }))),
    ...store.automations.filter((entry) => entry.notify?.connection === item.id).map(({ id, name }) => ({ kind: 'automations', id, name })),
  ],
});

/* Saving */

function uniqueId(kind, name) {
  const id = slug(name);
  if (!id) throw new DemoError('Give it a name.', { name: 'Give it a name.' });
  if (kind !== 'automations' && find(kind, id)) throw new DemoError('Choose another name.', { name: 'You already have one with this name.' });
  let free = id;
  for (let n = 2; find(kind, free); n++) free = `${id}-${n}`;
  return free;
}

function put(kind, id, item) {
  store[kind] = [...store[kind].filter((entry) => entry.id !== id), item].sort((a, b) => a.name.localeCompare(b.name));
  changed();
  return item;
}

function removeItem(kind, id, uses) {
  need(kind, id);
  if (uses.length) throw new DemoError(`Still used by ${uses.map((use) => use.name).join(', ')}. Remove it there first.`);
  store[kind] = store[kind].filter((item) => item.id !== id);
  changed();
  return { ok: true };
}

function saveAutomation(id, body) {
  const { refName, scheduleText, next, skipNext, problems, last, lastFinished, active, emptyStreak, insights, runs: past, stateSaved, ...rest } = body;
  const item = { ...usual(), ...rest, id };
  if (item.schedule.type === 'manual') item.scheduleOn = false;
  const paused = Boolean(item.scheduleOn) && Object.keys(problemsOf(item)).length > 0;
  if (paused) item.scheduleOn = false;
  return { ...describe(put('automations', id, item)), pausedBecauseIncomplete: paused };
}

function saveItem(kind, id, body) {
  const { usedBy, folder, ...item } = body;
  const [key, message] = kind === 'scripts' ? ['code', 'Write the script first.'] : ['instructions', kind === 'agents' ? 'Tell the agent who it is and how to work.' : 'Write the steps the agent should follow.'];
  if (!String(item[key] ?? '').trim()) throw new DemoError(message, { [key]: message });
  if (kind === 'skills' && !item.description?.trim()) throw new DemoError('Say when an agent should use this skill.', { description: 'Say when an agent should use this skill.' });
  return describeItem(kind, put(kind, id, { connections: [], skills: [], files: [], ...item, id, name: kind === 'skills' ? id : item.name }));
}

const CONNECTION_FIELDS = { smtp: { host: 'Enter the mail server, such as smtp.gmail.com.', user: 'Enter the account you sign in with.' }, 'copilot-mcp': { server: 'Choose a server.' }, apikey: { variable: 'Name the variable, such as SERVICE_API_KEY.' } };
function saveConnection(id, body) {
  const fields = Object.fromEntries(Object.entries({ name: 'Give it a name.', ...CONNECTION_FIELDS[body.type] }).filter(([key]) => !String(body[key] ?? '').trim()));
  if (Object.keys(fields).length) throw new DemoError(Object.values(fields)[0], fields);
  const { type, name, host, port, user, from, url, transport, command, server, variable } = body;
  const names = (list) => (Array.isArray(list) ? list.map((entry) => entry.name) : Object.keys(list ?? {})).filter(Boolean);
  // Passwords and keys typed into the demo are dropped here, not kept even in memory.
  const item = { id: id ?? uniqueId('connections', name), type, name, host, port, user, from: from || user, url, transport, command, args: Array.isArray(body.args) ? body.args : String(body.args ?? '').split(/\s+/).filter(Boolean), server, variable, headerNames: names(body.headers), envNames: names(body.env) };
  return describeConnection(put('connections', item.id, item));
}

const NO_FILES = 'The demo can’t read files on your computer.';
const ROUTES = {
  'GET bootstrap': () => ({ settings, empty: !store.automations.length, mailFile: '' }),
  'GET today': today,
  'GET badge': () => ({ attention: today().attention.length }),
  'GET settings': () => settings,
  'PUT settings': ({ body }) => { settings = { ...settings, ...body }; changed(); return settings; },
  'GET harnesses': () => store.harnesses,
  'POST harnesses/*/test': ({ id }) => { const lastTest = { ok: true, message: 'It answered.', at: iso(Date.now()) }; need('harnesses', id).lastTest = lastTest; return lastTest; },
  'GET schedule-health': () => ({ supported: true, label: settings.scheduler, problems: [] }),
  'POST schedule-health/repair': () => ({ supported: true, label: settings.scheduler, problems: [] }),
  'GET templates': () => seed.templates,
  'POST templates/*': ({ id }) => {
    const { name } = seed.templates.find((item) => item.id === id);
    const copy = structuredClone(seed.automations.find((item) => item.id === seed.templateFrom[id]));
    for (const { step } of eachStep(copy.steps)) if (step.type === 'agent') step.harness = '';
    return saveAutomation(uniqueId('automations', name), { ...copy, name, scheduleOn: false, notify: null, pullRequest: false });
  },
  'POST import/scan': () => [],
  'POST import': () => [],

  'GET automations': () => store.automations.map(describe),
  'POST automations': ({ body }) => saveAutomation(uniqueId('automations', body.name), body),
  'GET automations/*': ({ id }) => detail(id),
  'PUT automations/*': ({ id, body }) => { need('automations', id); return saveAutomation(id, body); },
  'DELETE automations/*': ({ id }) => { if (runsOf(id).some(live)) throw new DemoError('It is running. Cancel that run first.'); return removeItem('automations', id, []); },
  'POST automations/*/run': ({ id, body }) => startWith(need('automations', id), body),
  'GET automations/*/start': ({ id }) => { const { name, ask, separateCopy, projectSetup } = need('automations', id); return { name, ask, separateCopy, projectSetup, recent: [{ folder: project.folder, setupCommand: project.setupCommand }] }; },
  'GET folders': ({ query }) => listFolders(query.get('path'), query.get('nearest') === '1'),
  'POST folders': ({ body }) => createFolder(body),
  'GET project': ({ query }) => inspect(query.get('folder')),
  'POST project/approve': ({ body }) => { project = { ...project, approved: Boolean(body.approved) }; return project; },
  'POST automations/*/skip-next': ({ id, body }) => { if (body.skip) skips.add(id); else skips.delete(id); changed(); return detail(id); },
  'POST automations/*/forget': () => ({ ok: true }),
  'POST automations/*/schedule': ({ id, body }) => {
    const item = need('automations', id);
    const problem = Object.values(problemsOf(item))[0];
    if (body.on && problem) throw new DemoError(`It can’t be scheduled yet. ${problem}`);
    item.scheduleOn = Boolean(body.on);
    changed();
    return detail(id);
  },
  'POST automations/*/duplicate': ({ id }) => { const item = need('automations', id); const name = `${item.name} copy`; return saveAutomation(uniqueId('automations', name), { ...structuredClone(item), name, scheduleOn: false }); },

  'POST try': ({ body: { kind, item, prompt, inputs, harness } }) => {
    if (kind !== 'scripts' && !prompt?.trim()) throw new DemoError('Say what it should do.', { prompt: 'Say what it should do.' });
    const name = item.name || 'Draft';
    return start({ id: `try:${kind}:${item.id ?? 'draft'}`, name: `Test: ${name}`, harness: harness ?? 'copilot', overlap: 'skip', steps: [{ type: kind === 'scripts' ? 'script' : 'agent', name, ref: 'demo-try', prompt, inputs }] }, true);
  },

  'GET runs': ({ query }) => searchRuns(query),
  'GET runs/*': ({ run }) => runDetail(run),
  'GET runs/*/events': ({ run, query }) => run.private.events.filter((event) => event.id > (Number(query.get('after')) || 0)),
  'GET runs/*/log/*': ({ run, index }) => {
    const text = run.private.events.filter((event) => event.step_idx === Number(index)).map((event) => [event.title, event.text].filter(Boolean).join(': ')).join('\n');
    return { text, cut: false, size: text.length };
  },
  'GET runs/*/files/*': ({ run, index, query }) => {
    const text = run.steps.find((step) => step.idx === Number(index))?.contents?.[query.get('name')];
    if (text === undefined) throw missing('This file is no longer here.');
    return { text, cut: false, size: text.length };
  },
  'GET runs/*/changes': ({ run, query }) => {
    const { diffs, testDiffs } = run.private;
    const round = Number(query.get('round'));
    const text = round ? (query.get('part') === 'tests' ? testDiffs : diffs)[round] : Object.keys(diffs).flatMap((key) => [diffs[key], testDiffs[key]]).filter(Boolean).join('\n');
    if (!text) throw missing('No files changed.');
    return { text, cut: false, size: text.length };
  },
  'POST runs/*/cancel': ({ run }) => { if (live(run)) { finishRun(run, Date.now(), 'cancelled'); run.private.wake(); changed(); } return { ok: true }; },
  'POST runs/*/skip-step': ({ run, body }) => {
    const step = run.steps.find((entry) => entry.idx === Number(body.index));
    if (!['pending', 'running'].includes(step?.status)) throw new DemoError('This step has already finished.');
    const wasRunning = step.status === 'running';
    Object.assign(step, { status: 'skipped', finished_at: wasRunning ? iso(Date.now()) : null, summary: 'You skipped this step.' });
    if (wasRunning) run.private.wake();
    changed();
    return { ok: true };
  },
  'POST runs/*/handled': ({ run, body }) => { run.handled_at = body?.handled === false ? null : iso(Date.now()); changed(); return { ok: true }; },
  'POST runs/*/again': ({ run }) => (run.private.tryout ? start(run.private.definition, true) : startWith(need('automations', run.automation_id), run.given)),
  'POST runs/*/continue': () => { throw new DemoError('The demo can’t continue a run. Use Run again instead.'); },
  'DELETE runs/*': ({ run }) => { if (live(run)) throw new DemoError('Cancel this run first.'); runs.splice(runs.indexOf(run), 1); changed(); return { ok: true }; },

  'GET connections': () => ({ connections: store.connections.map(describeConnection), copilotServers: ['github'], secretStore: settings.secretStore }),
  'POST connections': ({ body }) => saveConnection(null, body),
  'PUT connections/*': ({ id, body }) => saveConnection(id, { ...need('connections', id), ...body }),
  'DELETE connections/*': ({ id }) => removeItem('connections', id, describeConnection(need('connections', id)).usedBy),
  'POST connections/*/test': ({ id }) => { const status = { ok: true, message: 'It works. (The demo doesn’t really check.)', at: iso(Date.now()) }; need('connections', id).status = status; changed(); return status; },
  'POST connections/*/send-test': () => { throw new DemoError('The demo can’t send email. Hearth on your computer can.'); },
  'POST connections/mail-scan': () => { throw new DemoError(NO_FILES, { file: NO_FILES }); },
};
for (const kind of ['agents', 'skills', 'scripts']) {
  ROUTES[`GET ${kind}`] = () => store[kind].map((item) => describeItem(kind, item));
  ROUTES[`POST ${kind}`] = ({ body }) => saveItem(kind, uniqueId(kind, body.name), body);
  ROUTES[`GET ${kind}/*`] = ({ id }) => describeItem(kind, need(kind, id));
  ROUTES[`PUT ${kind}/*`] = ({ id, body }) => { need(kind, id); return saveItem(kind, id, body); };
  ROUTES[`DELETE ${kind}/*`] = ({ id }) => removeItem(kind, id, usesOf(kind, id));
}

function answer(method, address, body) {
  const url = new URL(address, window.location.origin);
  const parts = url.pathname.slice(url.pathname.indexOf('/api/') + 5).split('/').map(decodeURIComponent);
  const route = ROUTES[`${method} ${parts.join('/')}`] ?? ROUTES[`${method} ${parts.map((part, index) => (index % 2 ? '*' : part)).join('/')}`];
  if (!route) throw missing('The demo doesn’t have this part.');
  const run = parts[0] === 'runs' && parts[1] ? runs.find((entry) => entry.id === parts[1]) : null;
  if (parts[0] === 'runs' && parts[1] && !run) throw missing('This run is no longer here. Reloading the demo starts it over.');
  return route({ id: parts[1], index: parts[3], run, body, query: url.searchParams });
}

const realFetch = window.fetch.bind(window);
window.fetch = async (address, options = {}) => {
  if (!String(address).startsWith('/api/')) return realFetch(address, options);
  const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  try {
    return reply(200, answer(options.method ?? 'GET', address, options.body && JSON.parse(options.body)));
  } catch (error) {
    if (error instanceof DemoError) return reply(error.status, { error: error.message, fields: error.fields });
    console.error(error);
    return reply(500, { error: 'The demo hit a problem. Reload the page to start over.' });
  }
};
window.EventSource = class extends EventTarget {
  constructor() { super(); streams.add(this); setTimeout(() => this.onopen?.(), 0); }
};

// Downloads can't come from a server here, so make the file in the browser.
document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[download]');
  if (!link || link.href.startsWith('blob:')) return;
  event.preventDefault();
  event.stopPropagation();
  const file = document.createElement('a');
  file.href = URL.createObjectURL(new Blob([answer('GET', link.href).text], { type: 'text/plain' }));
  file.download = new URL(link.href).searchParams.get('name') ?? (link.href.includes('/changes') ? 'changes.diff' : 'log.txt');
  file.click();
}, true);

document.querySelector('.demo-bar button').addEventListener('click', async ({ currentTarget: { dataset: { copy } } }) => {
  const { toast } = await import('../js/ui.js');
  try { await navigator.clipboard.writeText(copy); toast(`Copied “${copy}”. Paste it in a terminal.`); } catch { toast(`Type “${copy}” in a terminal to get Hearth.`); }
});

// The pull requests are made up too, so say what the link does instead of opening it.
document.addEventListener('click', async (event) => {
  if (!event.target.closest?.(`a[href^="${PULLS}"]`)) return;
  event.preventDefault();
  const { toast } = await import('../js/ui.js');
  toast('The demo has no real pull request. On your computer, this opens it on GitHub.');
}, true);

/* The past month */

const now = Date.now();
const HOUR = 3_600_000;
for (const item of store.harnesses) item.lastTest = { ok: true, message: 'It answered.', at: iso(now - 26 * HOUR) };
for (const item of store.connections) Object.assign(item, { status: { ok: true, message: 'It works.', at: iso(now - 26 * HOUR) }, usedAt: iso(now - 5 * HOUR) });
for (const automation of store.automations) {
  const times = nextRuns(automation.schedule, 40, new Date(now - 30 * 24 * HOUR)).filter((time) => time < now - 2 * 60_000);
  times.forEach((time, index) => { const n = times.length - 1 - index; writeHistory(newRun({ automation, trigger: 'schedule', at: time.getTime(), n }), n); });
}
const improve = (n, days, id) => writeHistory(newRun({ automation: find('automations', 'improve-tidepool'), trigger: 'manual', at: now - days * 24 * HOUR - 3 * HOUR, n, id }), n);
improve(1, 6);
writeHistory(newRun({ automation: { ...find('automations', 'build-features'), folder: project.folder }, trigger: 'manual', at: now - 4 * 24 * HOUR, n: 0, given: { folder: project.folder, requirements: seed.requirements, setupCommand: project.setupCommand } }), 0);
improve(0, 2, 'demo-loop'); // The website, the README and the demo bar link to this address.
for (const run of newest((entry) => entry.outcome === 'review').slice(1)) run.handled_at = iso(Date.parse(run.finished_at) + HOUR);
