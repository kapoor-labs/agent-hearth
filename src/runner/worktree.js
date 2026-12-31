import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getRun, update } from '../core/db.js';
import { slug } from '../core/definitions.js';
import { findExecutable, stepEnvironment } from '../core/environment.js';
import { capture } from '../core/exec.js';
import { copiesDir, ensureDir, isInside, isWindows, runDir } from '../core/paths.js';
import { killTree, sweepGroup } from './process.js';

const NO_HOOKS = ['-c', `core.hooksPath=${isWindows ? 'NUL' : '/dev/null'}`, '-c', 'commit.gpgsign=false', '-c', 'core.quotepath=false'];
export const SETUP_MINUTES = 20;

export async function git(cwd, args, { ok = [0], timeout = 120_000 } = {}) {
  const env = { ...stepEnvironment(), GIT_TERMINAL_PROMPT: '0' };
  const command = findExecutable('git', env);
  if (!command) throw new Error('Git isn’t installed, or isn’t on your PATH.');
  const result = await capture(command, [...NO_HOOKS, ...args], { cwd, env, timeout });
  if (!ok.includes(result.code)) throw new Error(`Git could not finish “${args[0]} ${args[1] ?? ''}”. ${(result.stderr || result.stdout).trim().slice(-600)}`);
  return result.stdout.trim();
}

/** Why a folder can't be used for a separate copy, or ''. */
export async function repositoryProblem(folder) {
  try {
    await git(folder, ['rev-parse', '--verify', 'HEAD']);
    return '';
  } catch (error) {
    if (/isn’t installed/.test(error.message)) return error.message;
    return 'A separate copy needs a Git project with at least one commit in this folder.';
  }
}

/** Makes a separate checkout on its own branch, so the user's folder and branch are never touched. */
export async function openCopy({ runId, name, folder, start }) {
  const problem = await repositoryProblem(folder);
  if (problem) throw new Error(problem);
  const repo = await git(folder, ['rev-parse', '--show-toplevel']);
  const inner = await git(folder, ['rev-parse', '--show-prefix']);
  const base = start ?? await git(folder, ['rev-parse', 'HEAD']);
  const baseBranch = await git(folder, ['branch', '--show-current']);
  const uncommitted = (await git(folder, ['status', '--porcelain'])).split('\n').filter(Boolean).length;
  const branch = `hearth/${slug(name) || 'automation'}-${runId}`;
  const root = path.join(ensureDir(copiesDir()), runId);
  await git(repo, ['worktree', 'add', '--quiet', '-b', branch, root, base]);
  const copy = { runId, repo, root, cwd: path.join(root, inner), branch, base, origin: base, head: base, baseBranch, uncommitted, open: true, tree: await git(root, ['rev-parse', 'HEAD^{tree}']) };
  update('runs', { id: runId }, { copy });
  return copy;
}

/** Runs the user's own setup command, such as “npm ci”. Resolves with the reason if it was stopped. */
export async function runSetup({ copy, command, stopped, onOutput }) {
  const env = stepEnvironment();
  const [program, args, extra] = isWindows ? [env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], { windowsVerbatimArguments: true }] : ['/bin/sh', ['-c', command], {}];
  let reason = null;
  let output = '';
  const code = await new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd: copy.cwd, env, detached: !isWindows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...extra });
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { output = (output + text).slice(-8000); });
    child.once('error', reject);
    child.once('exit', (exitCode) => {
      sweepGroup(child.pid);
      const late = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); resolve(exitCode ?? -1); }, 2000);
      child.once('close', () => { clearTimeout(late); resolve(exitCode ?? -1); });
    });
    stopped.then((why) => { if (child.exitCode === null && child.signalCode === null) { reason = why; killTree(child); } });
  });
  if (output.trim()) onOutput(output.trim().split('\n').slice(-40).join('\n'));
  if (reason === 'timeout') throw new Error(`The setup command didn't finish within ${SETUP_MINUTES} minutes.`);
  if (reason) return reason;
  if (code !== 0) throw new Error(`The setup command “${command}” failed. ${output.trim().split('\n').slice(-4).join('\n')}`);
  if (await saveCopy(copy, 'Set up the project copy')) copy.base = copy.head;
  update('runs', { id: copy.runId }, { copy });
  return null;
}

const countLines = (numstat) => numstat.split('\n').filter(Boolean).reduce((sum, line) => {
  const [added, removed] = line.split('\t');
  return { files: sum.files + 1, added: sum.added + (Number(added) || 0), removed: sum.removed + (Number(removed) || 0) };
}, { files: 0, added: 0, removed: 0 });

async function checkBranch(copy) {
  const now = await git(copy.root, ['branch', '--show-current']);
  if (now !== copy.branch) throw new Error(`An agent switched the project copy to another branch (${now || 'none'}). Its work is on ${copy.branch} up to the last finished round.`);
}

/** Saves everything in the copy as one commit. Returns what changed since the last time, or null. */
export async function saveCopy(copy, message) {
  await checkBranch(copy);
  await git(copy.root, ['add', '-A']);
  const tree = await git(copy.root, ['write-tree']);
  copy.head = await git(copy.root, ['rev-parse', 'HEAD']);
  if (tree === copy.tree) return null;
  const before = copy.tree;
  if (tree !== await git(copy.root, ['rev-parse', 'HEAD^{tree}'])) {
    const named = await git(copy.root, ['config', 'user.email'], { ok: [0, 1] });
    await git(copy.root, [...(named ? [] : ['-c', 'user.name=Hearth', '-c', 'user.email=hearth@localhost']), 'commit', '--quiet', '--no-verify', '-m', message.slice(0, 2000)]);
  }
  copy.tree = tree;
  copy.head = await git(copy.root, ['rev-parse', 'HEAD']);
  update('runs', { id: copy.runId }, { copy });
  return { ...countLines(await git(copy.root, ['diff', '--numstat', before, tree])), before, after: tree, commit: copy.head };
}

/** Drops anything left behind since the last save, so what was reviewed is what stays on the branch. */
export async function tidyCopy(copy) {
  await git(copy.root, ['checkout', '--quiet', '--force', copy.branch]);
  await git(copy.root, ['reset', '--quiet', '--hard', copy.head]);
  await git(copy.root, ['clean', '-fdq']);
}

/** Writes a readable list of changes to a file. */
export async function writeDiff(copy, from, to, file) {
  ensureDir(path.dirname(file));
  await git(copy.root, ['diff', '--no-color', '--no-ext-diff', `--output=${file}`, from, to]);
  return file;
}

export const diffFile = (runId, round, tests = false) => path.join(runDir(runId), 'changes', round ? `round-${round}${tests ? '-tests' : ''}.diff` : 'all.diff');

/** Keeps the branch, saves what is left, and removes the folder. Safe to call more than once. */
export async function closeCopy(runId, message = 'Unfinished work') {
  const copy = getRun(runId)?.copy;
  if (!copy?.open) return null;
  let problem = '';
  try {
    if (fs.existsSync(copy.root)) {
      try { await saveCopy(copy, message); } catch (error) { problem = error.message; }
      const tip = await git(copy.repo, ['rev-parse', copy.branch]);
      copy.changes = countLines(await git(copy.repo, ['diff', '--numstat', copy.base, tip]));
      copy.commits = Number(await git(copy.repo, ['rev-list', '--count', `${copy.base}..${tip}`]));
      if (copy.commits) await writeDiff(copy, copy.base, tip, diffFile(runId));
    }
  } catch (error) { problem ||= error.message; }
  // Work that could not be saved stays in its folder instead of being thrown away.
  if (problem) { copy.problem = `${problem} The folder was kept: ${copy.root}`; copy.open = false; update('runs', { id: runId }, { copy }); return copy; }
  await git(copy.repo, ['worktree', 'remove', '--force', copy.root], { ok: [0, 128] }).catch(() => {});
  if (isInside(copiesDir(), copy.root)) fs.rmSync(copy.root, { recursive: true, force: true, maxRetries: 3 });
  await git(copy.repo, ['worktree', 'prune']).catch(() => {});
  if (!copy.commits) { await git(copy.repo, ['branch', '-D', copy.branch]).catch(() => {}); copy.removed = true; }
  copy.open = false;
  update('runs', { id: runId }, { copy });
  return copy;
}
