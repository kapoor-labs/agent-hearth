import { capture } from '../core/exec.js';
import { isWindows } from '../core/paths.js';

export function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) { return error.code === 'EPERM'; }
}

/** A start-time stamp, so a reused process number is never mistaken for our old process. */
export async function processMark(pid) {
  const result = isWindows
    ? await capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${Number(pid)}).StartTime.Ticks`])
    : await capture('/bin/ps', ['-o', 'lstart=', '-p', String(Number(pid))], { env: { LC_ALL: 'C' } });
  return result.stdout.trim() || null;
}

async function descendants(root) {
  const { stdout } = await capture('/bin/ps', ['-axo', 'pid=,ppid=']);
  const children = new Map();
  for (const line of stdout.trim().split('\n')) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(pid);
  }
  const found = [];
  const queue = [root];
  while (queue.length) for (const pid of children.get(queue.shift()) ?? []) { found.push(pid); queue.push(pid); }
  return found;
}

const signal = (pid, name) => { try { process.kill(pid, name); } catch { /* already gone */ } };
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Ends a process and everything it started, including children that moved to their own group. */
export async function killPid(pid, { graceMs = 5000 } = {}) {
  if (!pid) return;
  if (isWindows) {
    await capture('taskkill', ['/PID', String(pid), '/T', '/F']);
    return;
  }
  const family = await descendants(pid);
  signal(-pid, 'SIGTERM');
  for (const child of family) signal(child, 'SIGTERM');
  const until = Date.now() + graceMs;
  while (Date.now() < until && [pid, ...family].some(isAlive)) await wait(50);
  signal(-pid, 'SIGKILL');
  for (const child of [...family, ...await descendants(pid)]) signal(child, 'SIGKILL');
}

export const killTree = (child, options) => killPid(child.pid, options);

/** Clears up background processes a step left behind after it finished. */
export function sweepGroup(pid) {
  if (!isWindows && pid) signal(-pid, 'SIGKILL');
}
