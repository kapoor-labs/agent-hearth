import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { all, createRun, exec, now, one, update } from '../core/db.js';
import { UserError, automationProblems, readItem, withGiven } from '../core/definitions.js';
import { copiesDir, ensureDir, homePath, packageRoot, runDir } from '../core/paths.js';
import { loadConnections } from '../connections/index.js';
import { isAlive } from './process.js';

/** Starts a runner that keeps going when the app, terminal or scheduler that started it is gone. */
export function detachRunner(args) {
  const log = path.join(ensureDir(homePath('logs')), 'runner.log');
  if (fs.existsSync(log) && fs.statSync(log).size > 2 * 1024 * 1024) fs.renameSync(log, `${log}.old`);
  const output = fs.openSync(log, 'a', 0o600);
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(packageRoot, 'bin/hearth.js'), 'run', ...args], { detached: true, windowsHide: true, stdio: ['ignore', output, output], cwd: homePath() });
  child.unref();
  fs.closeSync(output);
  return child;
}

export function activeRun(automationId) {
  return all("SELECT id, status, pid FROM runs WHERE automation_id = ? AND status IN ('queued', 'running') ORDER BY created_at", automationId)
    .find((run) => !run.pid || isAlive(run.pid));
}

export function startRun({ automationId, definition, trigger = 'manual', given, resume }) {
  definition ??= readItem('automations', automationId);
  if (!definition) throw new UserError('This automation no longer exists.');
  if (definition.broken) throw new UserError(definition.broken);
  if (!definition.items) {
    definition = withGiven(definition, given);
    const problems = automationProblems(definition, { connections: loadConnections(), starting: true });
    if (Object.keys(problems).length) throw new UserError(`It can’t run yet. ${Object.values(problems)[0]}`, problems);
  }
  if (resume) definition = { ...definition, resume };
  const active = activeRun(automationId);
  if (active && (definition.overlap !== 'queue' || all("SELECT id FROM runs WHERE automation_id = ? AND status = 'queued'", automationId).length)) {
    throw Object.assign(new UserError(definition.overlap === 'queue' ? 'One run is going and another is already waiting.' : 'It is already running.'), { status: 409, runId: active.id });
  }
  const runId = createRun({ definition, automationId, trigger });
  detachRunner(['--run-id', runId]).once('error', (error) => update('runs', { id: runId }, { status: 'failed', error: `It could not be started: ${error.message}`, finished_at: now() }));
  return runId;
}

const isActive = (run) => run && ['queued', 'running'].includes(run.status);

export function cancelRun(runId) {
  const run = one('SELECT * FROM runs WHERE id = ?', runId ?? '');
  if (!run) throw new UserError('There is no run with that number.');
  if (!isActive(run)) throw new UserError('This run has already finished.');
  // A row nobody has claimed yet can be closed here; the runner refuses to start closed rows.
  if (!run.pid && exec("UPDATE runs SET status = 'cancelled', summary = 'Cancelled before it started.', finished_at = ? WHERE id = ? AND pid IS NULL", now(), runId).changes) return;
  exec("INSERT INTO controls (run_id, action) VALUES (?, 'cancel')", runId);
}

export function skipStep(runId, index) {
  const step = one('SELECT status FROM steps WHERE run_id = ? AND idx = ?', runId, index);
  if (!isActive(one('SELECT status FROM runs WHERE id = ?', runId)) || step?.status !== 'running') throw new UserError('This step isn’t running any more.');
  exec("INSERT INTO controls (run_id, action, step_idx) VALUES (?, 'skip-step', ?)", runId, index);
}

export function setSkipNext(automationId, skip) {
  if (skip) exec('INSERT OR IGNORE INTO skips (automation_id, created_at) VALUES (?, ?)', automationId, now());
  else exec('DELETE FROM skips WHERE automation_id = ?', automationId);
}

export function deleteRun(runId) {
  if (isActive(one('SELECT status FROM runs WHERE id = ?', runId))) throw new UserError('Cancel this run before deleting it.');
  // A folder is only left when its work could not be saved. The branch always stays in the project.
  if (one('SELECT id FROM runs WHERE id = ?', runId)) fs.rmSync(path.join(copiesDir(), runId), { recursive: true, force: true });
  for (const table of ['events', 'steps', 'controls']) exec(`DELETE FROM ${table} WHERE run_id = ?`, runId);
  exec('DELETE FROM runs WHERE id = ?', runId);
  fs.rmSync(runDir(runId), { recursive: true, force: true });
}

/** Deletes finished runs older than the chosen number of days. 0 keeps everything. */
export function applyRetention(days) {
  if (!days) return 0;
  const old = all("SELECT id FROM runs WHERE created_at < ? AND status NOT IN ('queued', 'running')", new Date(Date.now() - days * 86_400_000).toISOString());
  for (const { id } of old) deleteRun(id);
  return old.length;
}
