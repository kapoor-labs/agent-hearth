import fs from 'node:fs';
import path from 'node:path';
import { all, exec, getRun, now, one, update } from '../core/db.js';
import { runDir } from '../core/paths.js';
import { closeCopy } from './worktree.js';
import { emailRun } from './notify.js';
import { isAlive, killPid, processMark } from './process.js';

const STALE_MS = 60_000;
const START_MS = 30_000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Deletes the per-step folders that can hold passwords for tool servers. */
export function clearPrivate(runId) {
  const steps = path.join(runDir(runId), 'steps');
  if (!fs.existsSync(steps)) return;
  for (const name of fs.readdirSync(steps)) fs.rmSync(path.join(steps, name, 'private'), { recursive: true, force: true });
}

async function close(run, message) {
  const changed = exec("UPDATE runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status IN ('queued', 'running')", message, now(), run.id).changes;
  if (!changed) return false;
  for (const step of all("SELECT * FROM steps WHERE run_id = ? AND status = 'running'", run.id)) {
    if (step.child_mark && isAlive(step.child_pid) && await processMark(step.child_pid) === step.child_mark) await killPid(step.child_pid);
    update('steps', { run_id: run.id, idx: step.idx }, { status: 'failed', error: 'Interrupted.', finished_at: now() });
  }
  exec("UPDATE steps SET status = 'not_run' WHERE run_id = ? AND status = 'pending'", run.id);
  exec('DELETE FROM locks WHERE run_id = ?', run.id);
  clearPrivate(run.id);
  await closeCopy(run.id).catch(() => {});
  await emailRun({ runId: run.id, definition: getRun(run.id).definition });
  return true;
}

/** Closes runs whose process is gone, so nothing shows as running forever. */
export async function recover({ recheckMs = 8000 } = {}) {
  let closed = 0;
  const suspicious = [];
  for (const run of all("SELECT * FROM runs WHERE status IN ('queued', 'running')")) {
    if (!run.pid) {
      if (Date.now() - Date.parse(run.created_at) > START_MS && await close(run, 'This run never started.')) closed++;
    } else if (!isAlive(run.pid)) {
      if (await close(run, 'This run was interrupted. The computer may have restarted, or the process was ended.')) closed++;
    } else if (Date.now() - Date.parse(run.heartbeat_at) > STALE_MS) suspicious.push(run);
  }
  if (suspicious.length) {
    // After the computer wakes up, a healthy run needs a moment to report in again.
    await wait(recheckMs);
    for (const run of suspicious) {
      if (one('SELECT heartbeat_at FROM runs WHERE id = ?', run.id)?.heartbeat_at === run.heartbeat_at && await close(run, 'This run stopped responding.')) closed++;
    }
  }
  return closed;
}
