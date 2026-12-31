import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UserError } from '../core/definitions.js';
import { expandHome, homePath, readJson, writeJson } from '../core/paths.js';
import { git, repositoryProblem } from './worktree.js';

const INSTRUCTIONS = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.claude/CLAUDE.md', '.github/copilot-instructions.md'];
const FOLDERS = ['.github/instructions', '.github/agents', '.github/hooks', '.claude/agents', '.claude/hooks'];
const SKILLS = ['.github/skills', '.claude/skills', '.agents/skills'];
const SERVERS = ['.mcp.json', '.github/mcp.json'];
const SETTINGS = ['.claude/settings.json', '.claude/settings.local.json', '.github/copilot/settings.json', '.github/copilot/settings.local.json'];
const PLACES = [...INSTRUCTIONS, ...FOLDERS, ...SKILLS, ...SERVERS, ...SETTINGS];

/** How a fresh copy usually gets its packages back. Only offered; the user decides. */
const INSTALL = { 'package-lock.json': 'npm ci', 'pnpm-lock.yaml': 'pnpm install --frozen-lockfile', 'yarn.lock': 'yarn install --frozen-lockfile', 'uv.lock': 'uv sync' };

const slashes = (file) => file.replaceAll('\\', '/');

/** Files as they are in a folder right now. */
function onDisk(root) {
  const isFile = (file) => { try { return fs.statSync(path.join(root, file)).isFile(); } catch { return false; } };
  const inside = (folder, recursive) => { try { return fs.readdirSync(path.join(root, folder), { recursive }).map((name) => slashes(`${folder}/${name}`)); } catch { return []; } };
  return {
    files: async (places) => places.flatMap((place) => {
      if (isFile(place)) return [place];
      if (SKILLS.some((folder) => place.endsWith(folder))) return inside(place, false).map((folder) => `${folder}/SKILL.md`).filter(isFile);
      return inside(place, true).filter(isFile);
    }),
    read: async (file) => fs.readFileSync(path.join(root, file), 'utf8'),
  };
}

/** Files as they are in the last commit, which is what a separate copy starts from. */
const inCommit = (root) => ({
  files: async (places) => (await git(root, ['ls-tree', '-r', '--name-only', '--full-tree', 'HEAD', '--', ...places])).split('\n').filter(Boolean),
  read: (file) => git(root, ['show', `HEAD:${file}`]),
});

/** Every command in a hooks or settings file, whichever tool it was written for. */
function commandsIn(value, found = []) {
  if (!value || typeof value !== 'object') return found;
  for (const [key, entry] of Object.entries(value)) {
    if (['command', 'bash', 'powershell'].includes(key) && typeof entry === 'string') found.push(entry);
    else commandsIn(entry, found);
  }
  return found;
}

const describeServer = (name, server) => ({ name, runs: String(server?.url ?? [server?.command, ...(Array.isArray(server?.args) ? server.args : [])].filter(Boolean).join(' ')).slice(0, 300) });

/**
 * What a project brings for agents. Instructions, skills and agents are only text. Tool servers, hooks and
 * settings can start programs, so those have a fingerprint that the user approves.
 */
async function readSetup(source, inner = '') {
  const prefix = inner && !inner.endsWith('/') ? `${inner}/` : inner;
  const files = [...new Set(await source.files([...PLACES, ...(prefix ? PLACES.map((place) => prefix + place) : [])]))].sort();
  const local = (file) => (prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file);
  const setup = { instructions: [], skills: [], agents: [], servers: [], hooks: [], mcpServers: {} };
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    const place = local(file);
    const skill = SKILLS.find((folder) => place.startsWith(`${folder}/`));
    if (INSTRUCTIONS.includes(place) || (place.startsWith('.github/instructions/') && place.endsWith('.md'))) setup.instructions.push(file);
    else if (skill) { const [name, rest] = place.slice(skill.length + 1).split(/\/(.*)/s); if (rest === 'SKILL.md') setup.skills.push(name); }
    else if (/^\.(github|claude)\/agents\/.*\.md$/.test(place)) setup.agents.push(path.posix.basename(place).replace(/(\.agent)?\.md$/, ''));
    else if (SERVERS.includes(place) || SETTINGS.includes(place) || /^\.(github|claude)\/hooks\//.test(place)) {
      const text = (await source.read(file)).replaceAll('\r\n', '\n').trim();
      hash.update(`${file}\0${text}\0`);
      let data = null;
      try { data = JSON.parse(text); } catch { /* listed below without its commands */ }
      if (SERVERS.includes(place) && data) {
        Object.assign(setup.mcpServers, data.mcpServers ?? data.servers);
        for (const [name, server] of Object.entries(data.mcpServers ?? data.servers ?? {})) setup.servers.push(describeServer(name, server));
      } else if (place.endsWith('.json') && !(data && !Object.keys(data).length)) setup.hooks.push({ file, commands: [...new Set(commandsIn(data))].map((command) => command.slice(0, 300)) });
    }
  }
  for (const key of ['skills', 'agents']) setup[key] = [...new Set(setup[key])];
  const needsApproval = setup.servers.length + setup.hooks.length > 0;
  return { ...setup, needsApproval, fingerprint: needsApproval ? hash.digest('hex') : '' };
}

const approvalsFile = () => homePath('approved-projects.json');
const real = (folder) => { try { return fs.realpathSync.native(folder); } catch { return path.resolve(folder); } };
const isApproved = (repo, setup) => !setup.needsApproval || readJson(approvalsFile(), {})[real(repo)] === setup.fingerprint;

/** The setup a step is about to work with. Read again before every step, because an earlier one may have changed it. */
export async function projectSetup({ root, cwd = root, repo = root }) {
  const setup = await readSetup(onDisk(root), slashes(path.relative(real(root), real(cwd))));
  return { ...setup, root, cwd, approved: isApproved(repo, setup) };
}

/** The top folder of the project a folder belongs to, or the folder itself when it isn't in Git. */
export async function projectRoot(folder) {
  try { return await git(folder, ['rev-parse', '--show-toplevel']); } catch { return folder; }
}

const namesOnly = ({ instructions, skills, agents, servers, hooks, needsApproval, approved }) => ({
  instructions, skills, agents, servers: servers.map((server) => server.name), hooks: hooks.map((hook) => hook.file), needsApproval, approved,
});
export { namesOnly as setupSummary };

/** One sentence for the run's log. */
export function setupText({ instructions, skills, agents, servers, hooks, approved }) {
  const parts = [
    instructions.length && `instructions (${instructions.join(', ')})`, skills.length && `skills (${skills.join(', ')})`, agents.length && `agents (${agents.join(', ')})`,
    approved && servers.length && `tool servers (${servers.map((server) => server.name).join(', ')})`, approved && hooks.length && `hooks and settings (${hooks.map((hook) => hook.file).join(', ')})`,
  ].filter(Boolean);
  const held = [servers.length && 'tool servers', hooks.length && 'hooks and settings'].filter(Boolean).join(', ');
  return `${parts.length ? `Using the project’s own ${parts.join(', ')}.` : 'The project has no agent setup of its own that could be used.'}${approved ? '' : ` Its ${held} were left out, because you haven’t approved them as they are now.`}`;
}

/** What the start form and the editor show about a folder. */
export async function inspectProject(folder, { separateCopy = false } = {}) {
  const wanted = expandHome(folder);
  if (!path.isAbsolute(wanted) || !fs.existsSync(wanted) || !fs.statSync(wanted).isDirectory()) return { problem: 'This folder does not exist. Use a full path.' };
  const root = await projectRoot(wanted);
  const problem = separateCopy ? await repositoryProblem(wanted) : '';
  if (problem) return { problem };
  const setup = await readSetup(separateCopy ? inCommit(root) : onDisk(root), slashes(path.relative(real(root), real(wanted))));
  let uncommitted = 0;
  if (separateCopy) uncommitted = (await git(wanted, ['status', '--porcelain'])).split('\n').filter(Boolean).length;
  const { mcpServers: _private, ...shown } = setup;
  const setupCommand = INSTALL[Object.keys(INSTALL).find((file) => fs.existsSync(path.join(wanted, file)))] ?? '';
  return { ...shown, root, uncommitted, setupCommand, approved: isApproved(root, setup) };
}

/** Remembers that the user allows a project's tool servers and hooks, exactly as they were shown. */
export async function approveProject({ folder, separateCopy, fingerprint, approved = true }) {
  const found = await inspectProject(folder, { separateCopy });
  if (found.problem) throw new UserError(found.problem, { folder: found.problem });
  if (approved && found.fingerprint !== fingerprint) throw new UserError('The project’s setup has changed since it was shown. Look at it again first.');
  const saved = readJson(approvalsFile(), {});
  if (approved && found.needsApproval) saved[real(found.root)] = found.fingerprint;
  else delete saved[real(found.root)];
  writeJson(approvalsFile(), saved);
  return inspectProject(folder, { separateCopy });
}
