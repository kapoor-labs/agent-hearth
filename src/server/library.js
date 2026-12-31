import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UserError, exists, isId, itemFolder, readItem, saveItem, slug } from '../core/definitions.js';
import { parseFrontmatter } from '../core/frontmatter.js';
import { expandHome, packageRoot, readJson } from '../core/paths.js';
import { loadSettings } from '../core/settings.js';
import { localModels } from '../harness/local.js';

const folders = (root) => (fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }) : []);

function sources(folder) {
  if (folder) {
    const root = expandHome(folder);
    if (!path.isAbsolute(root) || !fs.existsSync(root)) throw new UserError('That folder does not exist.', { folder: 'Enter the full path to a folder.' });
    return ['.github', '.claude', '.copilot', '.agents', '.'].map((name) => path.join(root, name));
  }
  return [path.join(os.homedir(), '.copilot'), path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.agents')];
}

/** Finds agents and skills written for Copilot CLI or Claude Code. */
export function scanImport(folder) {
  const found = [];
  const seen = new Set();
  const add = (kind, id, file, name) => {
    const real = fs.realpathSync(file);
    if (!isId(id) || seen.has(real)) return;
    seen.add(real);
    const { data } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    found.push({ kind, id, name: String(data.name || name), description: String(data.description ?? ''), path: file, exists: exists(kind, id) });
  };
  for (const source of sources(folder)) {
    for (const entry of folders(path.join(source, 'agents'))) {
      if (entry.name.endsWith('.md')) { const name = entry.name.replace(/(\.agent)?\.md$/, ''); add('agents', slug(name), path.join(source, 'agents', entry.name), name); }
    }
    for (const entry of folders(path.join(source, 'skills'))) {
      const file = path.join(source, 'skills', entry.name, 'SKILL.md');
      if (fs.existsSync(file)) add('skills', slug(entry.name), file, entry.name);
    }
  }
  return found;
}

/** Copies the chosen items. Nothing is run, and imported agents can only read until the user allows more. */
export function importItems(folder, paths) {
  const chosen = scanImport(folder).filter((item) => paths.includes(item.path) && !item.exists);
  for (const item of chosen) {
    if (item.kind === 'skills') {
      const target = itemFolder('skills', item.id);
      fs.cpSync(path.dirname(item.path), target, { recursive: true, dereference: true, filter: (file) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(file) });
      const { instructions, description } = readItem('skills', item.id);
      saveItem('skills', item.id, { name: item.id, instructions: instructions || 'No instructions were found in the original.', description: description || item.name });
    } else {
      const { data, body } = parseFrontmatter(fs.readFileSync(item.path, 'utf8'));
      const allowed = readItem('agents', item.id);
      if (!allowed) saveItem('agents', item.id, { name: item.name, description: String(data.description ?? ''), instructions: body || item.name, permissions: ['read'], models: {}, skills: [], connections: [] });
    }
  }
  return chosen.map(({ kind, id, name }) => ({ kind, id, name }));
}

const templateRoot = path.join(packageRoot, 'templates');
export const listTemplates = () => folders(templateRoot).filter((entry) => entry.isDirectory() && entry.name !== 'shared')
  .map((entry) => ({ id: entry.name, ...readJson(path.join(templateRoot, entry.name, 'template.json'), {}) }))
  .sort((a, b) => a.order - b.order);

// Git can give these files Windows line endings, which would make an unchanged copy look edited.
const readTemplate = (file) => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

const freeId = (kind, wanted) => {
  let id = wanted;
  for (let n = 2; exists(kind, id); n++) id = `${wanted}-${n}`;
  return id;
};

/** Copies a starter into the workspace. Everything it adds belongs to the user from then on. */
export function useTemplate(templateId) {
  const template = listTemplates().find((entry) => entry.id === templateId);
  if (!template) throw new UserError('That starter no longer exists.');
  const root = path.join(templateRoot, template.id);
  const renamed = {};
  for (const [name, data] of Object.entries(template.scripts ?? {})) {
    const code = readTemplate(path.join(root, `${name}.mjs`));
    const same = readItem('scripts', name)?.code === code;
    const id = same ? name : freeId('scripts', name);
    renamed[`script/${name}`] = id;
    if (!same) saveItem('scripts', id, { ...data, runtime: 'node', code }, { create: true });
  }
  for (const [name, data] of Object.entries(template.agents ?? {})) {
    const own = path.join(root, `${name}.md`);
    const instructions = readTemplate(fs.existsSync(own) ? own : path.join(templateRoot, 'shared', `${name}.md`)).trim();
    // “local” means the first model on this computer, if Copilot CLI knows one.
    const models = { ...data.models };
    if (models.copilot === 'local') models.copilot = localModels()[0]?.id ?? '';
    const same = readItem('agents', name)?.instructions === instructions;
    const id = same ? name : freeId('agents', name);
    renamed[`agent/${name}`] = id;
    if (!same) saveItem('agents', id, { ...data, models, instructions }, { create: true });
  }
  const id = freeId('automations', template.id);
  const { automation } = template;
  const place = (step) => (step.type === 'repeat' ? { ...step, steps: step.steps.map(place) }
    : { ...step, ref: renamed[`${step.type}/${step.ref}`], inputs: Object.fromEntries(Object.entries(step.inputs ?? {}).map(([key, value]) => [key, String(value).replace(/^~/, os.homedir())])) });
  return saveItem('automations', id, {
    ...automation, name: id === template.id ? automation.name : `${automation.name} ${id.split('-').at(-1)}`, harness: loadSettings().defaultHarness, scheduleOn: false,
    steps: automation.steps.map(place),
  }, { create: true });
}
