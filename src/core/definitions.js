import fs from 'node:fs';
import path from 'node:path';
import { formatFrontmatter, parseFrontmatter } from './frontmatter.js';
import { eachStep } from './plan.js';
import { ensureDir, isInside, writeFileAtomic, writeJson, expandHome } from './paths.js';
import { scheduleProblem } from './schedule.js';
import { isEmail, loadSettings } from './settings.js';

export const KINDS = ['agents', 'skills', 'scripts', 'automations'];
export const HARNESSES = ['copilot', 'claude'];
export const PERMISSIONS = ['read', 'write', 'shell', 'web'];
export const MAX_ROUNDS = 15;
export const MAX_REQUIREMENTS = 60_000;
/** Copilot CLI refuses a smaller --max-ai-credits. */
export const MIN_CREDITS = 30;
export const RUNTIMES = { node: 'main.mjs', python: 'main.py', bash: 'main.sh', powershell: 'main.ps1' };

export class UserError extends Error {
  constructor(message, fields) {
    super(message);
    this.fields = fields;
    this.status = 400;
  }
}

export const isId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(id) && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(id);
export const slug = (name) => String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

const list = (value) => (Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(',').map((item) => item.trim()).filter(Boolean) : []);
const text = (value) => (typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value));

function location(kind, id) {
  if (!KINDS.includes(kind)) throw new UserError('Unknown item type.');
  if (!isId(id)) throw new UserError('Use lowercase letters, numbers and dashes for the file name.');
  const root = path.join(loadSettings().workspace, kind);
  return {
    agents: { file: path.join(root, `${id}.md`), remove: path.join(root, `${id}.md`) },
    skills: { file: path.join(root, id, 'SKILL.md'), remove: path.join(root, id) },
    scripts: { file: path.join(root, id, 'script.json'), remove: path.join(root, id) },
    automations: { file: path.join(root, `${id}.json`), remove: path.join(root, `${id}.json`) },
  }[kind];
}

export const itemFolder = (kind, id) => path.dirname(location(kind, id).file);
export const exists = (kind, id) => isId(id) && fs.existsSync(location(kind, id).file);

const readers = {
  agents(id, file) {
    const { data, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    return {
      id, name: text(data.name) || id, description: text(data.description), instructions: body,
      models: { copilot: text(data['copilot-model']), claude: text(data['claude-model']) },
      permissions: list(data.permissions ?? ['read']).filter((item) => PERMISSIONS.includes(item)),
      skills: list(data.skills), connections: list(data.connections),
    };
  },
  skills(id, file) {
    const { data, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    const folder = path.dirname(file);
    const files = fs.readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
      .filter((name) => name !== 'SKILL.md');
    return { id, name: text(data.name) || id, description: text(data.description), instructions: body, files };
  },
  scripts(id, file) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const main = path.join(path.dirname(file), RUNTIMES[data.runtime] ?? '');
    return {
      id, name: text(data.name) || id, description: text(data.description), runtime: data.runtime,
      platforms: list(data.platforms), inputs: Array.isArray(data.inputs) ? data.inputs : [],
      connections: list(data.connections), code: fs.existsSync(main) ? fs.readFileSync(main, 'utf8') : '',
    };
  },
  automations(id, file) {
    return normalizeAutomation({ ...JSON.parse(fs.readFileSync(file, 'utf8')), id });
  },
};

const normalizeStep = (step) => ({
  name: text(step.name).trim(), type: step.type === 'agent' ? 'agent' : 'script', ref: text(step.ref),
  ...(step.type === 'agent'
    ? { prompt: text(step.prompt), harness: HARNESSES.includes(step.harness) ? step.harness : '', model: text(step.model).trim() }
    : { inputs: Object.fromEntries(Object.entries(step.inputs ?? {}).map(([key, value]) => [key, text(value)])) }),
  timeoutMinutes: Number(step.timeoutMinutes) || 15,
  onFailure: ['stop', 'continue', 'retry'].includes(step.onFailure) ? step.onFailure : 'stop',
  retries: Math.min(5, Math.max(1, Math.trunc(Number(step.retries)) || 1)),
});

const normalizeRepeat = (step) => ({
  name: text(step.name).trim(), type: 'repeat', max: Math.min(MAX_ROUNDS, Math.max(1, Math.trunc(Number(step.max)) || MAX_ROUNDS)),
  steps: (Array.isArray(step.steps) ? step.steps : []).filter((inner) => inner?.type !== 'repeat')
    .map((inner, at, all) => ({ ...normalizeStep(inner), ...(inner.role === 'test' && at < all.length - 1 ? { role: 'test' } : {}) })),
});

export function normalizeAutomation(data) {
  return {
    id: data.id, name: text(data.name).trim(), description: text(data.description).trim(),
    harness: HARNESSES.includes(data.harness) ? data.harness : loadSettings().defaultHarness,
    folder: text(data.folder).trim(),
    separateCopy: Boolean(data.separateCopy), pullRequest: Boolean(data.separateCopy && data.pullRequest), setupCommand: text(data.setupCommand).trim(),
    projectSetup: Boolean(data.projectSetup),
    ask: { folder: Boolean(data.ask?.folder), requirements: Boolean(data.ask?.requirements) },
    steps: (Array.isArray(data.steps) ? data.steps : []).map((step) => (step.type === 'repeat' ? normalizeRepeat(step) : normalizeStep(step))),
    schedule: data.schedule ?? { type: 'manual' },
    scheduleOn: Boolean(data.scheduleOn),
    overlap: data.overlap === 'queue' ? 'queue' : 'skip',
    timeoutMinutes: Number(data.timeoutMinutes) || 60,
    limits: { credits: Number(data.limits?.credits) || 0, dollars: Number(data.limits?.dollars) || 0 },
    emptyRunNotice: Number.isFinite(Number(data.emptyRunNotice ?? 3)) ? Math.max(0, Math.trunc(Number(data.emptyRunNotice ?? 3))) : 3,
    notify: data.notify?.connection
      ? { connection: text(data.notify.connection), to: text(data.notify.to).trim(), when: ['always', 'useful', 'problem'].includes(data.notify.when) ? data.notify.when : 'useful' }
      : null,
  };
}

export const asksFirst = (automation) => Boolean(automation.ask?.folder || automation.ask?.requirements);

/** Fills in what the user said when they started a run. The saved automation stays as it is. */
export function withGiven(automation, given = {}) {
  const next = { ...automation };
  if (automation.ask?.folder && given.folder !== undefined) next.folder = expandHome(given.folder);
  if (automation.ask?.folder && automation.separateCopy && given.setupCommand !== undefined) next.setupCommand = text(given.setupCommand).trim();
  if (automation.ask?.requirements) next.given = { requirements: text(given.requirements).trim() };
  return next;
}

export function readItem(kind, id) {
  const { file } = location(kind, id);
  if (!fs.existsSync(file)) return null;
  try {
    return readers[kind](id, file);
  } catch (error) {
    return { id, name: id, broken: `${path.basename(file)} can't be read: ${error.message}`, ...(kind === 'automations' ? { steps: [], schedule: { type: 'manual' } } : {}) };
  }
}

/** What to call a step: its own name, or the name of the agent or script it uses. */
export function stepName(step, items) {
  if (step.name) return step.name;
  if (step.type === 'repeat') return 'Repeat until approved';
  const kind = `${step.type}s`;
  return items?.[`${kind}/${step.ref}`]?.name || (exists(kind, step.ref) && readItem(kind, step.ref)?.name) || step.ref;
}

export function listItems(kind) {
  const root = path.join(loadSettings().workspace, kind);
  if (!fs.existsSync(root)) return [];
  const extension = { agents: '.md', automations: '.json' }[kind];
  return fs.readdirSync(root, { withFileTypes: true })
    .map((entry) => (extension ? entry.isFile() && entry.name.endsWith(extension) && entry.name.slice(0, -extension.length) : entry.isDirectory() && entry.name))
    .filter((id) => id && exists(kind, id))
    .map((id) => readItem(kind, id))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A quick look for Git's folder. The run itself checks with Git. */
function insideRepository(folder) {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return true;
    if (path.dirname(at) === at) return false;
  }
}

/**
 * Returns { field: message } for everything that would stop this automation from running.
 * What it asks for at the start only has to be there when it is `starting`.
 */
export function automationProblems(automation, { connections = [], starting = false } = {}) {
  const problems = {};
  if (!automation.name) problems.name = 'Give this automation a name.';
  if (!automation.steps.length) problems.steps = 'Add at least one step.';
  automation.steps.forEach((step, index) => {
    if (step.type !== 'repeat') return;
    if (step.steps.length < 2) problems[`steps.${index}.steps`] = 'Add a step that does the work and an agent that reviews it.';
    else if (step.steps.at(-1).type !== 'agent') problems[`steps.${index}.steps`] = 'The last step in here has to be an agent, because it decides when the work is approved.';
    else {
      const tests = step.steps.filter((inner) => inner.role === 'test');
      if (tests.length > 1) problems[`steps.${index}.steps`] = 'Use one tester in here.';
      else if (tests.length && (step.steps.at(-2) !== tests[0] || step.steps.length < 3)) problems[`steps.${index}.steps`] = 'The tester has to come after the work and right before the review.';
      else if (tests.length && tests[0].type !== 'agent') problems[`steps.${index}.steps`] = 'The tester has to be an agent, because it reports what passed and what failed.';
    }
  });
  eachStep(automation.steps).forEach(({ step, key }) => {
    const item = step.ref && exists(`${step.type}s`, step.ref) ? readItem(`${step.type}s`, step.ref) : null;
    if (!step.ref) problems[`${key}.ref`] = `Choose ${step.type === 'agent' ? 'an agent' : 'a script'}.`;
    else if (!item) problems[`${key}.ref`] = `“${step.ref}” no longer exists.`;
    else if (item.broken) problems[`${key}.ref`] = item.broken;
    else {
      for (const id of item.connections ?? []) if (!connections.some((entry) => entry.id === id)) problems[`${key}.ref`] = `${item.name} uses a connection that no longer exists (${id}).`;
      for (const id of item.skills ?? []) if (!exists('skills', id)) problems[`${key}.ref`] = `${item.name} uses a skill that no longer exists (${id}).`;
      if (step.type === 'script') {
        for (const input of item.inputs) if (input.required && !step.inputs[input.name] && !input.default) problems[`${key}.inputs.${input.name}`] = `${input.label || input.name} is needed.`;
      }
      if (step.type === 'agent' && (step.harness || automation.harness) === 'claude') {
        for (const id of item.connections ?? []) if (connections.find((entry) => entry.id === id)?.type === 'copilot-mcp') problems[`${key}.ref`] = `${item.name} uses a tool server set up in Copilot CLI, which Claude Code can't use.`;
      }
    }
    if (step.type === 'agent' && !step.prompt.trim()) problems[`${key}.prompt`] = 'Say what the agent should do.';
    if (!(step.timeoutMinutes > 0 && step.timeoutMinutes <= 1440)) problems[`${key}.timeoutMinutes`] = 'Use 1 to 1440 minutes.';
  });
  if (!(automation.timeoutMinutes > 0 && automation.timeoutMinutes <= 1440)) problems.timeoutMinutes = 'Use 1 to 1440 minutes.';
  if (automation.folder && !(path.isAbsolute(automation.folder) && fs.existsSync(automation.folder))) problems.folder = 'This folder does not exist. Use a full path.';
  else if (!automation.folder && automation.ask?.folder) { if (starting) problems.folder = 'Choose the project folder.'; }
  else if (automation.separateCopy && !automation.folder) problems.folder = 'Choose the project folder to copy.';
  else if (automation.separateCopy && !insideRepository(automation.folder)) problems.folder = 'A separate copy needs a Git project, and this folder isn’t in one.';
  const usesCopilot = eachStep(automation.steps).some(({ step }) => step.type === 'agent' && (step.harness || automation.harness) === 'copilot');
  if (usesCopilot && automation.limits.credits > 0 && automation.limits.credits < MIN_CREDITS) problems['limits.credits'] = `Copilot CLI accepts ${MIN_CREDITS} credits or more. Use 0 for no limit.`;
  const schedule = scheduleProblem(automation.schedule);
  if (schedule) problems.schedule = schedule;
  else if (asksFirst(automation) && automation.schedule.type !== 'manual') problems.schedule = 'This automation asks for details when it starts, so it can only be started by hand.';
  if (starting && automation.ask?.requirements && !automation.given?.requirements) problems.requirements = 'Say what should be built.';
  else if (automation.given?.requirements?.length > MAX_REQUIREMENTS) problems.requirements = `Keep this under ${MAX_REQUIREMENTS.toLocaleString('en')} characters. Put longer documents in the project and name the file here.`;
  if (automation.notify) {
    if (!connections.some((entry) => entry.id === automation.notify.connection && entry.type === 'smtp')) problems['notify.connection'] = 'Choose an email connection.';
    if (!isEmail(automation.notify.to)) problems['notify.to'] = 'Enter an email address.';
    else if (!loadSettings().approvedRecipients.includes(automation.notify.to.toLowerCase())) problems['notify.to'] = 'Add this address to the approved recipients in Settings first.';
  }
  return problems;
}

const writers = {
  agents(id, file, data) {
    if (!text(data.instructions).trim()) throw new UserError('Write some instructions.', { instructions: 'Tell the agent who it is and how to work.' });
    writeFileAtomic(file, formatFrontmatter({
      name: text(data.name).trim(), description: text(data.description).trim(),
      'copilot-model': text(data.models?.copilot).trim(), 'claude-model': text(data.models?.claude).trim(),
      permissions: list(data.permissions).filter((item) => PERMISSIONS.includes(item)).concat(list(data.permissions).length ? [] : ['none']),
      skills: list(data.skills).filter(isId), connections: list(data.connections).filter(isId),
    }, text(data.instructions)), 0o644);
  },
  skills(id, file, data) {
    const fields = {};
    if (!text(data.description).trim()) fields.description = 'Say when an agent should use this skill.';
    if (!text(data.instructions).trim()) fields.instructions = 'Write the steps the agent should follow.';
    if (Object.keys(fields).length) throw new UserError('This skill isn’t finished.', fields);
    const previous = fs.existsSync(file) ? parseFrontmatter(fs.readFileSync(file, 'utf8')).data : {};
    writeFileAtomic(file, formatFrontmatter({ ...previous, name: id, description: text(data.description).trim() }, text(data.instructions)), 0o644);
  },
  scripts(id, file, data) {
    if (!RUNTIMES[data.runtime]) throw new UserError('Choose a language.', { runtime: 'Choose a language.' });
    if (!text(data.code).trim()) throw new UserError('This script is empty.', { code: 'Write the script.' });
    const inputs = (Array.isArray(data.inputs) ? data.inputs : []).filter((input) => input.name);
    for (const input of inputs) if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(input.name)) throw new UserError(`“${input.name}” can’t be used as an input name.`, { inputs: 'Input names use letters, numbers and underscores, starting with a letter.' });
    const folder = ensureDir(path.dirname(file));
    writeFileAtomic(path.join(folder, RUNTIMES[data.runtime]), text(data.code), 0o644);
    writeJson(file, {
      name: text(data.name).trim(), description: text(data.description).trim(), runtime: data.runtime,
      platforms: list(data.platforms).filter((item) => ['darwin', 'win32'].includes(item)),
      inputs: inputs.map((input) => ({ name: input.name, label: text(input.label), default: text(input.default), required: Boolean(input.required) })),
      connections: list(data.connections).filter(isId),
    });
  },
  automations(id, file, data) {
    const { id: _id, ...rest } = normalizeAutomation(data);
    writeJson(file, rest);
  },
};

export function saveItem(kind, id, data, { create = false } = {}) {
  if (!text(data.name).trim()) throw new UserError('Give it a name.', { name: 'Give it a name.' });
  const target = location(kind, id);
  if (create && fs.existsSync(target.file)) throw new UserError('That name is taken.', { name: 'Something with this name already exists.' });
  writers[kind](id, target.file, data);
  return readItem(kind, id);
}

export function deleteItem(kind, id) {
  const target = location(kind, id);
  if (!isInside(loadSettings().workspace, target.remove)) throw new UserError('That is outside your workspace.');
  fs.rmSync(target.remove, { recursive: true, force: true });
}

/** Where an agent, skill, script or connection is used, so it isn't deleted from under something. */
export function usedBy(kind, id) {
  const uses = [];
  const add = (type, item) => uses.push({ kind: type, id: item.id, name: item.name });
  if (kind === 'agents' || kind === 'scripts') {
    for (const item of listItems('automations')) if (eachStep(item.steps).some(({ step }) => `${step.type}s` === kind && step.ref === id)) add('automations', item);
  }
  if (kind === 'skills') for (const item of listItems('agents')) if (item.skills?.includes(id)) add('agents', item);
  if (kind === 'connections') {
    for (const item of [...listItems('agents')]) if (item.connections?.includes(id)) add('agents', item);
    for (const item of [...listItems('scripts')]) if (item.connections?.includes(id)) add('scripts', item);
    for (const item of listItems('automations')) if (item.notify?.connection === id) add('automations', item);
  }
  return uses;
}
