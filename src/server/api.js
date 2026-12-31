import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { all, exec, getRun, getSteps, now, one, readRun } from '../core/db.js';
import { HARNESSES, RUNTIMES, UserError, asksFirst, automationProblems, deleteItem, exists, isId, itemFolder, listItems, normalizeAutomation, readItem, stepName, saveItem, slug, usedBy } from '../core/definitions.js';
import { planSlots } from '../core/plan.js';
import { ensureDir, homePath, isInside, packageRoot, readJson, runDir } from '../core/paths.js';
import { describeSchedule, nextRuns } from '../core/schedule.js';
import { isEmail, loadSettings, saveSettings, webHost } from '../core/settings.js';
import { copilotServers, deleteConnection, describeConnections, getConnection, importMail, loadConnections, readMailSettings, saveConnection, sendTestEmail, testConnection } from '../connections/index.js';
import { secretStoreLabel } from '../connections/secrets.js';
import { harnessStatus, testHarness } from '../harness/index.js';
import { emptyStreak } from '../runner/run.js';
import { continuePoint } from '../runner/resume.js';
import { activeRun, applyRetention, cancelRun, deleteRun, setSkipNext, skipStep, startRun } from '../runner/start.js';
import { approveProject, inspectProject } from '../runner/project.js';
import { stepFolder } from '../runner/step.js';
import { diffFile } from '../runner/worktree.js';
import { repairSchedules, scheduleHealth, schedulerLabel, setSchedule, syncSchedule } from '../scheduler/index.js';
import { createFolder, listFolders } from './folders.js';
import { importItems, listTemplates, scanImport, useTemplate } from './library.js';

const { version } = readJson(path.join(packageRoot, 'package.json'), {});
const LIBRARY = ['agents', 'skills', 'scripts'];
const REAL = "automation_id NOT LIKE 'try:%'";
const missing = (message) => Object.assign(new UserError(message), { status: 404 });

let health = { at: 0, value: null };
export async function refreshHealth() {
  try { health = { at: Date.now(), value: await scheduleHealth() }; } catch (error) { health = { at: Date.now(), value: { supported: true, label: schedulerLabel(), problems: [{ id: '', name: 'Schedules', message: `They could not be checked: ${error.message}` }] } }; }
  return health.value;
}
const currentHealth = () => (Date.now() - health.at < 60_000 && health.value ? health.value : refreshHealth());

const harnessCache = new Map();
async function harnessInfo(fresh = false) {
  return Promise.all(HARNESSES.map(async (id) => {
    const cached = harnessCache.get(id);
    if (!fresh && cached && Date.now() - cached.at < 120_000) return cached.value;
    const value = await harnessStatus(id);
    harnessCache.set(id, { at: Date.now(), value });
    return value;
  }));
}

const publicSettings = () => {
  const { accessKey, env, ...rest } = loadSettings();
  return { ...rest, dataFolder: homePath(), secretStore: secretStoreLabel(), scheduler: schedulerLabel(), platform: process.platform, version, home: os.homedir() };
};

const RUN_COLUMNS = 'id, automation_id, automation_name, trigger, status, outcome, summary, error, created_at, started_at, finished_at, handled_at, harness, metrics, usage, loops, copy';
const listRuns = (where, params, limit, offset = 0) => all(`SELECT ${RUN_COLUMNS} FROM runs WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...params, limit, offset).map((row) => {
  const { definition, ...run } = readRun(row);
  return run;
});

function progressOf(run) {
  if (run.status !== 'running') return run;
  const { steps } = getRun(run.id).definition;
  const current = one("SELECT idx, name, round, rounds FROM steps WHERE run_id = ? AND status = 'running' ORDER BY idx DESC", run.id);
  return { ...run, stepCount: steps.length, step: current ? { index: planSlots({ steps })[current.idx]?.position ?? current.idx, name: current.name, round: current.round, rounds: current.rounds } : null };
}

const withNames = (step) => (step.type === 'repeat' ? { ...step, steps: step.steps.map(withNames) } : { ...step, refName: step.ref && stepName({ ...step, name: '' }) });

function describeAutomation(item, connections = loadConnections()) {
  if (item.broken) return { id: item.id, name: item.name, broken: item.broken, steps: [], schedule: { type: 'manual' }, scheduleText: '', next: [], problems: {} };
  const skipNext = Boolean(one('SELECT 1 AS yes FROM skips WHERE automation_id = ?', item.id));
  const [last] = listRuns("automation_id = ? AND status NOT IN ('queued', 'running')", [item.id], 1);
  const [lastFinished] = listRuns("automation_id = ? AND status IN ('succeeded', 'failed')", [item.id], 1);
  const [active] = listRuns("automation_id = ? AND status IN ('queued', 'running')", [item.id], 1);
  return {
    ...item, steps: item.steps.map(withNames), scheduleText: describeSchedule(item.schedule), next: item.scheduleOn ? nextRuns(item.schedule, 3) : [], skipNext,
    problems: automationProblems(item, { connections }), last: last ?? null, lastFinished: lastFinished ?? null, active: active ? progressOf(active) : null, emptyStreak: emptyStreak(item.id),
  };
}

async function today() {
  const connections = describeConnections();
  const automations = listItems('automations').map((item) => describeAutomation(item, connections));
  const attention = [];
  for (const item of automations) {
    if (item.broken) attention.push({ type: 'broken', id: item.id, name: item.name, message: item.broken });
    else if (item.lastFinished?.status === 'failed' && !item.lastFinished.handled_at) attention.push({ type: 'failed', id: item.id, name: item.name, runId: item.lastFinished.id, message: item.lastFinished.error || 'The last run failed.', at: item.lastFinished.finished_at });
    if (item.emptyRunNotice && item.emptyStreak >= item.emptyRunNotice && !item.lastFinished?.handled_at) attention.push({ type: 'empty', id: item.id, name: item.name, runId: item.lastFinished.id, scheduled: item.scheduleOn, message: `The last ${item.emptyStreak} runs found nothing. It may not be worth running like this.`, at: item.lastFinished.finished_at });
    if (item.scheduleOn && Object.keys(item.problems).length) attention.push({ type: 'setup', id: item.id, name: item.name, message: `Its next run will fail. ${Object.values(item.problems)[0]}` });
  }
  for (const run of listRuns(`${REAL} AND outcome = 'review' AND handled_at IS NULL`, [], 20)) attention.push({ type: 'review', id: run.automation_id, name: run.automation_name, runId: run.id, message: run.summary || 'A person needs to look at this result.', at: run.finished_at });
  const schedule = await currentHealth();
  if (schedule.problems.length) attention.push({ type: 'schedule', name: schedule.problems.map((item) => item.name).join(', '), message: schedule.problems[0].message });
  for (const item of connections) if (item.status && !item.status.ok) attention.push({ type: 'connection', id: item.id, name: item.name, message: item.status.message, at: item.status.at });
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  return {
    attention,
    running: listRuns("status IN ('queued', 'running')", [], 20).map(progressOf),
    upcoming: automations.filter((item) => item.next.length).map(({ id, name, next, skipNext, scheduleText }) => ({ id, name, next: next[0], skipNext, scheduleText })).sort((a, b) => a.next - b.next).slice(0, 6),
    recent: listRuns(`${REAL} AND status NOT IN ('queued', 'running')`, [], 8),
    week: one(`SELECT COUNT(*) AS runs, COALESCE(SUM(outcome = 'results'), 0) AS useful, COALESCE(SUM(status = 'failed'), 0) AS failed FROM runs WHERE ${REAL} AND created_at > ? AND status IN ('succeeded', 'failed')`, since),
    automationCount: automations.length,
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
  const where = [query.get('tests') === '1' ? "automation_id LIKE 'try:%'" : REAL];
  const params = [];
  for (const [key, column] of [['automation', 'automation_id'], ['status', 'status'], ['outcome', 'outcome'], ['trigger', 'trigger']]) {
    if (query.get(key)) { where.push(`${column} = ?`); params.push(query.get(key)); }
  }
  if (query.get('harness')) { where.push('EXISTS (SELECT 1 FROM steps WHERE steps.run_id = runs.id AND steps.harness = ?)'); params.push(query.get('harness')); }
  if (Number(query.get('days'))) { where.push('created_at > ?'); params.push(new Date(Date.now() - Number(query.get('days')) * 86_400_000).toISOString()); }
  if (query.get('q')) {
    where.push("(automation_name LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR error LIKE ? ESCAPE '\\' OR result LIKE ? ESCAPE '\\')");
    const like = `%${query.get('q').replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like, like);
  }
  const clause = where.join(' AND ');
  const offset = Math.max(0, Math.trunc(Number(query.get('offset'))) || 0);
  const wanted = query.get('q') ?? '';
  const withFound = (run) => {
    if (!wanted || [run.automation_name, run.summary, run.error].some((value) => value?.toLowerCase().includes(wanted.toLowerCase()))) return run;
    return { ...run, found: excerpt(one('SELECT result FROM runs WHERE id = ?', run.id)?.result, wanted) };
  };
  return {
    total: one(`SELECT COUNT(*) AS n FROM runs WHERE ${clause}`, ...params).n,
    runs: listRuns(clause, params, 40, offset).map(progressOf).map(withFound),
    automations: all(`SELECT automation_id AS id, automation_name AS name, MAX(created_at) AS at FROM runs WHERE ${REAL} GROUP BY automation_id ORDER BY name`).map(({ id, name }) => ({ id, name })),
  };
}

/** Lists what a step saved. Links are followed first, so a file can't point outside the folder. */
function outputFiles(runId, step) {
  const root = path.join(stepFolder(runId, step.idx, step.name), 'output');
  if (!fs.existsSync(root)) return [];
  const real = fs.realpathSync(root);
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).slice(0, 500).flatMap((entry) => {
    const file = path.join(entry.parentPath, entry.name);
    try {
      return isInside(real, fs.realpathSync(file)) ? [{ name: path.relative(root, file).replaceAll('\\', '/'), size: fs.statSync(file).size }] : [];
    } catch (error) {
      // A step that is still running can remove or rename a file after it was listed.
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  });
}

const readText = (file, limit) => {
  const { size } = fs.statSync(file);
  const handle = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(size, limit));
    fs.readSync(handle, buffer, 0, buffer.length, Math.max(0, size - limit));
    return { text: buffer.toString('utf8'), cut: size > limit, size };
  } finally { fs.closeSync(handle); }
};

function runDetail(id) {
  const run = getRun(id);
  if (!run) throw missing('This run is no longer here. It may have been deleted.');
  const result = path.join(runDir(id), 'result.md');
  const { pid, heartbeat_at: beat, definition, ...rest } = run;
  const slots = planSlots(definition);
  if (rest.copy) rest.copy = { ...rest.copy, hasDiff: fs.existsSync(diffFile(run.id)) };
  return {
    ...rest, tryout: Boolean(definition.tryout), overlap: definition.overlap, plannedSteps: definition.steps.map((step) => ({ name: stepName(step, definition.items), type: step.type, max: step.max })),
    ask: definition.ask,
    continueFrom: continuePoint(run),
    continued: (definition.resume && one('SELECT id FROM runs WHERE id = ?', definition.resume.runId)?.id) || null,
    given: asksFirst(definition) ? { folder: definition.folder, requirements: definition.given?.requirements ?? '', setupCommand: definition.setupCommand } : null,
    folder: runDir(id), automationExists: exists('automations', run.automation_id), result: fs.existsSync(result) ? fs.readFileSync(result, 'utf8') : '',
    steps: getSteps(id).map(({ child_pid: child, child_mark: mark, ...step }) => ({ ...step, position: slots[step.idx]?.position, reviews: Boolean(slots[step.idx]?.reviews), tests: Boolean(slots[step.idx]?.tests), prompt: slots[step.idx]?.step.prompt ?? '', files: outputFiles(id, step), hasLog: fs.existsSync(path.join(stepFolder(id, step.idx, step.name), 'log.txt')) })),
  };
}

/** What the start form offers: projects used before, newest first, each with the command that set up its copy. */
function startDetails(id) {
  const item = readItem('automations', id);
  if (!item || item.broken) throw missing('This automation no longer exists.');
  const seen = new Map();
  const add = ({ folder, setupCommand }) => { if (folder && !seen.has(folder) && fs.existsSync(folder)) seen.set(folder, setupCommand ?? ''); };
  for (const { folder, setupCommand } of all(`SELECT json_extract(definition, '$.folder') AS folder, json_extract(definition, '$.setupCommand') AS setupCommand FROM runs WHERE ${REAL} AND json_extract(definition, '$.folder') != '' ORDER BY automation_id = ? DESC, created_at DESC LIMIT 200`, id)) add({ folder, setupCommand });
  listItems('automations').forEach(add);
  return { name: item.name, ask: item.ask, separateCopy: item.separateCopy, projectSetup: item.projectSetup, recent: [...seen].slice(0, 8).map(([folder, setupCommand]) => ({ folder, setupCommand })) };
}

function stepFile(id, index, name) {
  const step = getSteps(id).find((entry) => entry.idx === Number(index));
  if (!step) throw missing('This step is not here.');
  const folder = stepFolder(id, step.idx, step.name);
  if (name === undefined) return path.join(folder, 'log.txt');
  const file = path.join(folder, 'output', name);
  if (!isInside(path.join(folder, 'output'), file) || !fs.existsSync(file) || !isInside(fs.realpathSync(path.join(folder, 'output')), fs.realpathSync(file)) || !fs.statSync(file).isFile()) throw missing('This file is no longer here.');
  return file;
}

function insights(id) {
  const runs = all(`SELECT ${RUN_COLUMNS} FROM runs WHERE automation_id = ? AND status IN ('succeeded', 'failed') ORDER BY created_at DESC LIMIT 30`, id).map(readRun).reverse();
  const seconds = (run) => (run.started_at && run.finished_at ? (Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000 : 0);
  const sum = (key) => runs.reduce((total, run) => total + (run.usage?.[key] ?? 0), 0);
  const sorted = runs.map(seconds).sort((a, b) => a - b);
  return {
    count: runs.length, succeeded: runs.filter((run) => run.status === 'succeeded').length, useful: runs.filter((run) => run.outcome === 'results').length,
    medianSeconds: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0, credits: sum('credits'), premiumRequests: sum('premiumRequests'), dollars: sum('dollars'),
    runs: runs.map((run) => ({ id: run.id, at: run.created_at, status: run.status, outcome: run.outcome, seconds: seconds(run), summary: run.error || run.summary, metrics: run.metrics })),
  };
}

function automationDetail(id) {
  const item = readItem('automations', id);
  if (!item) throw missing('This automation no longer exists.');
  return { ...describeAutomation(item), insights: insights(id), runs: listRuns('automation_id = ?', [id], 15).map(progressOf), stateSaved: fs.existsSync(homePath('state', id)) };
}

/** Saves even when something is missing, so work isn't lost, but an unfinished automation is never scheduled. */
async function saveAutomation(id, body, create) {
  const next = normalizeAutomation({ ...body, id });
  const problems = automationProblems(next, { connections: loadConnections() });
  const incomplete = Object.keys(problems).length > 0;
  if (next.schedule.type === 'manual') next.scheduleOn = false;
  const paused = next.scheduleOn && incomplete;
  saveItem('automations', id, { ...next, scheduleOn: next.scheduleOn && !incomplete }, { create });
  try { await syncSchedule(id); } catch (error) {
    if (next.scheduleOn) {
      saveItem('automations', id, { ...next, scheduleOn: false });
      throw new UserError(`Saved, but it could not be scheduled: ${error.message}`);
    }
  }
  health.at = 0;
  return { ...describeAutomation(readItem('automations', id)), pausedBecauseIncomplete: paused };
}

const newId = (kind, name) => {
  const id = slug(name ?? '');
  if (!String(name ?? '').trim()) throw new UserError('Give it a name.', { name: 'Give it a name.' });
  if (!isId(id)) throw new UserError('Choose another name.', { name: 'Use letters or numbers in the name.' });
  if (kind !== 'automations') return id;
  let free = id;
  for (let n = 2; exists(kind, free); n++) free = `${id}-${n}`;
  return free;
};

/** Tests an agent, skill or script straight from its editor, without saving an automation. */
function tryItem({ kind, item, prompt, inputs, harness }) {
  if (!LIBRARY.includes(kind)) throw new UserError('That can’t be tried.');
  const name = String(item?.name || 'Draft');
  const id = item.id && isId(item.id) ? item.id : 'draft';
  const step = { name, ref: id, timeoutMinutes: 10 };
  const items = {};
  if (kind === 'scripts') {
    if (!RUNTIMES[item.runtime] || !String(item.code ?? '').trim()) throw new UserError('Write the script first.', { code: 'Write the script first.' });
    Object.assign(step, { type: 'script', inputs });
    items[`scripts/${id}`] = { ...item, inputs: item.inputs ?? [], connections: item.connections ?? [] };
  } else {
    if (!String(prompt ?? '').trim()) throw new UserError('Say what it should do.', { prompt: 'Say what it should do.' });
    if (kind === 'skills' && !exists('skills', id)) throw new UserError('Save the skill first.');
    Object.assign(step, { type: 'agent', prompt });
    items[`agents/${id}`] = kind === 'agents'
      ? { ...item, models: item.models ?? {}, permissions: item.permissions ?? [], skills: item.skills ?? [], connections: item.connections ?? [] }
      : { name: 'Skill tester', description: 'Tries a skill', instructions: `Use the ${id} skill for this request.`, models: {}, permissions: ['read'], skills: [id], connections: [] };
  }
  const definition = { ...normalizeAutomation({ name: `Test: ${name}`, harness, steps: [step], timeoutMinutes: 10 }), id: undefined, items, tryout: true };
  return { runId: startRun({ automationId: `try:${kind}:${id}`, definition }) };
}

async function saveAppSettings(body) {
  const patch = {};
  const fields = {};
  const previous = loadSettings();
  if (body.workspace !== undefined) {
    const workspace = String(body.workspace).trim().replace(/^~(?=$|[\\/])/, os.homedir());
    if (!path.isAbsolute(workspace) || path.dirname(workspace) === workspace) fields.workspace = 'Enter the full path to a folder.';
    else try { ensureDir(workspace); fs.accessSync(workspace, fs.constants.W_OK); patch.workspace = workspace; } catch { fields.workspace = 'Hearth can’t save files in that folder.'; }
  }
  if (body.defaultHarness !== undefined) { if (HARNESSES.includes(body.defaultHarness)) patch.defaultHarness = body.defaultHarness; else fields.defaultHarness = 'Choose one.'; }
  if (body.defaultModels) patch.defaultModels = { copilot: String(body.defaultModels.copilot ?? '').trim(), claude: String(body.defaultModels.claude ?? '').trim() };
  if (body.approvedRecipients) {
    const addresses = [...new Set(body.approvedRecipients.map((item) => String(item).trim().toLowerCase()).filter(Boolean))];
    const bad = addresses.find((item) => !isEmail(item));
    if (bad) fields.approvedRecipients = `“${bad}” is not an email address.`; else patch.approvedRecipients = addresses;
  }
  if (body.retentionDays !== undefined) { const days = Number(body.retentionDays); if (Number.isInteger(days) && days >= 0 && days <= 3650) patch.retentionDays = days; else fields.retentionDays = 'Enter a number of days, or 0 to keep everything.'; }
  if (body.webAddress !== undefined) { const host = String(body.webAddress).trim() && webHost(body.webAddress); if (host === null) fields.webAddress = 'Enter an https address without a path, such as hearth.example.com.'; else patch.webAddress = host; }
  if (body.onboarded !== undefined) patch.onboarded = Boolean(body.onboarded);
  if (Object.keys(fields).length) throw new UserError('Some settings need another look.', fields);
  saveSettings(patch);
  if (patch.workspace && patch.workspace !== previous.workspace) health = { at: Date.now(), value: await repairSchedules() };
  if (patch.retentionDays !== undefined) applyRetention(patch.retentionDays);
  return publicSettings();
}

const describeItem = (kind, item) => ({ ...item, usedBy: usedBy(kind, item.id), folder: itemFolder(kind, item.id) });

export async function handleApi({ method, path: route, query, body }) {
  const parts = route.split('/').filter(Boolean).map(decodeURIComponent);
  const [area, id, action, index] = parts;
  const is = (wantedMethod, ...pattern) => method === wantedMethod && parts.length === pattern.length && pattern.every((part, at) => part === '*' || part === parts[at]);

  if (is('GET', 'bootstrap')) {
    const nearby = path.join(process.cwd(), '.env');
    const hasMail = !loadConnections().some((entry) => entry.type === 'smtp') && fs.existsSync(nearby) && /^\s*SMTP_HOST=/m.test(fs.readFileSync(nearby, 'utf8'));
    return { settings: publicSettings(), empty: !listItems('automations').length, mailFile: hasMail ? nearby : '' };
  }
  if (is('GET', 'today')) return today();
  if (is('GET', 'badge')) return { attention: (await today()).attention.length };

  if (area === 'automations') {
    if (is('GET', 'automations')) { const connections = loadConnections(); return listItems('automations').map((item) => describeAutomation(item, connections)); }
    if (is('POST', 'automations')) return saveAutomation(newId('automations', body.name), body, true);
    if (is('GET', 'automations', '*')) return automationDetail(id);
    if (is('PUT', 'automations', '*')) { if (!exists('automations', id)) throw missing('This automation no longer exists.'); return saveAutomation(id, body, false); }
    if (is('DELETE', 'automations', '*')) {
      if (activeRun(id)) throw new UserError('It is running. Cancel that run first.');
      const item = readItem('automations', id);
      deleteItem('automations', id);
      try { await syncSchedule(id); } catch (error) {
        if (item && !item.broken) saveItem('automations', id, item);
        throw new UserError(`It was not deleted, because its schedule could not be removed: ${error.message}`);
      }
      setSkipNext(id, false);
      fs.rmSync(homePath('state', id), { recursive: true, force: true });
      health.at = 0;
      return { ok: true };
    }
    if (is('POST', 'automations', '*', 'run')) return { runId: startRun({ automationId: id, given: body ?? {} }) };
    if (is('GET', 'automations', '*', 'start')) return startDetails(id);
    if (is('POST', 'automations', '*', 'skip-next')) { setSkipNext(id, Boolean(body.skip)); return automationDetail(id); }
    if (is('POST', 'automations', '*', 'forget')) { fs.rmSync(homePath('state', id), { recursive: true, force: true }); return { ok: true }; }
    if (is('POST', 'automations', '*', 'schedule')) {
      const item = readItem('automations', id);
      if (body.on && item && !item.broken) {
        const problems = automationProblems(item, { connections: loadConnections() });
        if (Object.keys(problems).length) throw new UserError(`It can’t be scheduled yet. ${Object.values(problems)[0]}`, problems);
      }
      await setSchedule(id, Boolean(body.on));
      health.at = 0;
      return automationDetail(id);
    }
    if (is('POST', 'automations', '*', 'duplicate')) {
      const item = readItem('automations', id);
      if (!item || item.broken) throw missing('This automation can’t be copied.');
      const name = `${item.name} copy`;
      return saveAutomation(newId('automations', name), { ...item, name, scheduleOn: false }, true);
    }
  }

  if (LIBRARY.includes(area)) {
    if (is('GET', area)) return listItems(area).map((item) => describeItem(area, item));
    if (is('POST', area)) return describeItem(area, saveItem(area, newId(area, body.name), body, { create: true }));
    if (is('GET', area, '*')) { const item = readItem(area, id); if (!item) throw missing('This is no longer here.'); return describeItem(area, item); }
    if (is('PUT', area, '*')) { if (!exists(area, id)) throw missing('This is no longer here.'); return describeItem(area, saveItem(area, id, body)); }
    if (is('DELETE', area, '*')) {
      const uses = usedBy(area, id);
      if (uses.length) throw new UserError(`Still used by ${uses.map((use) => use.name).join(', ')}. Remove it there first.`);
      deleteItem(area, id);
      return { ok: true };
    }
  }
  if (is('GET', 'folders')) return listFolders(query.get('path'), { nearest: query.get('nearest') === '1' });
  if (is('POST', 'folders')) return createFolder(body.parent, body.name);
  if (is('GET', 'project')) return inspectProject(query.get('folder'), { separateCopy: query.get('separateCopy') === '1' });
  if (is('POST', 'project', 'approve')) return approveProject(body);
  if (is('POST', 'try')) return tryItem(body);
  if (is('GET', 'templates')) return listTemplates().map(({ id: templateId, name, description, needs }) => ({ id: templateId, name, description, needs }));
  if (is('POST', 'templates', '*')) return useTemplate(id);
  if (is('POST', 'import', 'scan')) return scanImport(body.folder);
  if (is('POST', 'import')) return importItems(body.folder, Array.isArray(body.paths) ? body.paths : []);

  if (area === 'runs') {
    if (is('GET', 'runs')) return searchRuns(query);
    if (is('GET', 'runs', '*')) return runDetail(id);
    if (is('GET', 'runs', '*', 'events')) return all('SELECT id, step_idx, at, type, title, text FROM events WHERE run_id = ? AND id > ? ORDER BY id LIMIT 2000', id, Number(query.get('after')) || 0);
    if (is('GET', 'runs', '*', 'log', '*')) {
      const file = stepFile(id, index);
      if (!fs.existsSync(file)) throw missing('There is no log for this step.');
      return query.get('download') ? { download: file } : readText(file, 300_000);
    }
    if (is('GET', 'runs', '*', 'files', '*')) {
      const file = stepFile(id, index, query.get('name') ?? '');
      return query.get('download') ? { download: file } : readText(file, 300_000);
    }
    if (is('GET', 'runs', '*', 'changes')) {
      const round = Math.trunc(Number(query.get('round'))) || 0;
      const file = diffFile(getRun(id)?.id ?? '', round, query.get('part') === 'tests');
      if (!getRun(id) || !fs.existsSync(file)) throw missing('There is no list of changes here.');
      if (query.get('download')) return { download: file };
      const { size } = fs.statSync(file);
      return { text: fs.readFileSync(file).subarray(0, 300_000).toString('utf8'), cut: size > 300_000, size };
    }
    if (is('POST', 'runs', '*', 'cancel')) return cancelRun(id);
    if (is('POST', 'runs', '*', 'skip-step')) return skipStep(id, Number(body.index));
    if (is('POST', 'runs', '*', 'handled')) { exec('UPDATE runs SET handled_at = ? WHERE id = ?', body.handled === false ? null : now(), id); return { ok: true }; }
    if (is('POST', 'runs', '*', 'again')) {
      const run = getRun(id);
      if (!run) throw missing('This run is no longer here.');
      return { runId: startRun({ automationId: run.automation_id, definition: run.definition.tryout ? run.definition : undefined, given: { folder: run.definition.folder, setupCommand: run.definition.setupCommand, ...run.definition.given } }) };
    }
    if (is('POST', 'runs', '*', 'continue')) {
      const run = getRun(id);
      if (!run) throw missing('This run is no longer here.');
      const point = continuePoint(run);
      if (!point) throw new UserError('This run can’t continue from where it stopped. Use Run again instead.');
      return { runId: startRun({ automationId: run.automation_id, resume: { runId: id, position: point.position } }) };
    }
    if (is('DELETE', 'runs', '*')) return deleteRun(id);
  }

  if (area === 'connections') {
    if (is('GET', 'connections')) return { connections: describeConnections(), copilotServers: copilotServers(), secretStore: secretStoreLabel() };
    if (is('POST', 'connections')) return saveConnection({ ...body, id: undefined });
    if (is('POST', 'connections', 'mail-scan')) {
      const { values, password } = await readMailSettings(body.file);
      return { host: values.SMTP_HOST, user: values.SMTP_USER, recipient: values.REPORT_TO || values.SMTP_USER, hasPassword: Boolean(password) };
    }
    if (is('POST', 'connections', 'mail-import')) return importMail(body.file);
    if (is('PUT', 'connections', '*')) return saveConnection({ ...body, id });
    if (is('DELETE', 'connections', '*')) return deleteConnection(id);
    if (is('POST', 'connections', '*', 'test')) return testConnection(id);
    if (is('POST', 'connections', '*', 'send-test')) {
      if (!getConnection(id)) throw missing('This connection no longer exists.');
      await sendTestEmail(id, body.to);
      return { ok: true };
    }
  }

  if (is('GET', 'harnesses')) return harnessInfo(query.get('fresh') === '1');
  if (is('POST', 'harnesses', '*', 'test') && HARNESSES.includes(id)) { const result = await testHarness(id); harnessCache.delete(id); return result; }
  if (is('GET', 'settings')) return publicSettings();
  if (is('PUT', 'settings')) return saveAppSettings(body);
  if (is('GET', 'schedule-health')) return refreshHealth();
  if (is('POST', 'schedule-health', 'repair')) { health = { at: Date.now(), value: await repairSchedules() }; return health.value; }
  throw missing('Not found.');
}
