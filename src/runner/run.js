import fs from 'node:fs';
import path from 'node:path';
import { all, createRun, exec, getRun, getSteps, now, one, transaction, update } from '../core/db.js';
import { automationProblems, readItem, stepName } from '../core/definitions.js';
import { ensureDir, runDir, writeFileAtomic } from '../core/paths.js';
import { loadConnections } from '../connections/index.js';
import { sendRunEmail } from './notify.js';
import { runOutcome, sumUsage } from './outcome.js';
import { isAlive } from './process.js';
import { clearPrivate, recover } from './recover.js';
import { runStep } from './step.js';

const HEARTBEAT_MS = 5000;
const POLL_MS = 400;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Watches for Cancel and Skip clicks, time limits and shutdown signals. */
function controller(runId, minutes) {
  let ended = null;
  let current = null;
  const stopCurrent = (reason) => { current?.resolve(reason); };
  const end = (reason) => { ended ??= reason; stopCurrent(ended); };
  const poll = setInterval(() => {
    for (const row of all('SELECT * FROM controls WHERE run_id = ? AND handled = 0 ORDER BY id', runId)) {
      exec('UPDATE controls SET handled = 1 WHERE id = ?', row.id);
      if (row.action === 'cancel') end('cancel');
      if (row.action === 'skip-step' && current?.index === row.step_idx) stopCurrent('skip');
    }
  }, POLL_MS);
  const beat = setInterval(() => exec('UPDATE runs SET heartbeat_at = ? WHERE id = ?', now(), runId), HEARTBEAT_MS);
  const onSignal = () => end('cancel');
  for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, onSignal);
  let limit;
  return {
    get ended() { return ended; },
    startClock() { limit = setTimeout(() => end('run-timeout'), minutes * 60_000); },
    forStep(index, stepMinutes) {
      let resolve;
      const stopped = new Promise((done) => { resolve = done; });
      const timer = setTimeout(() => resolve('timeout'), stepMinutes * 60_000);
      current = { index, resolve };
      if (ended) resolve(ended);
      return { stopped, release() { clearTimeout(timer); current = null; } };
    },
    close() {
      clearInterval(poll); clearInterval(beat); clearTimeout(limit);
      for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.off(name, onSignal);
    },
  };
}

function takeLock(automationId, runId) {
  return transaction(() => {
    const lock = one('SELECT run_id FROM locks WHERE automation_id = ?', automationId);
    if (lock && lock.run_id !== runId) {
      const holder = one('SELECT status, pid FROM runs WHERE id = ?', lock.run_id);
      if (holder && ['queued', 'running'].includes(holder.status) && isAlive(holder.pid)) return false;
    }
    exec('INSERT OR REPLACE INTO locks (automation_id, run_id) VALUES (?, ?)', automationId, runId);
    return true;
  });
}

const skipRun = (runId, summary) => update('runs', { id: runId }, { status: 'skipped', summary, finished_at: now() });

/** How many finished runs in a row, newest first, found nothing. */
export function emptyStreak(automationId) {
  let count = 0;
  for (const row of all("SELECT status, outcome FROM runs WHERE automation_id = ? AND status IN ('succeeded', 'failed') ORDER BY created_at DESC LIMIT 50", automationId)) {
    if (row.status !== 'succeeded' || row.outcome !== 'nothing') break;
    count++;
  }
  return count;
}

/** Runs an automation in this process, from claiming its row to sending the email. */
export async function runAutomation(automationId, { trigger = 'manual', runId } = {}) {
  await recover();
  let definition;
  if (runId) {
    const row = getRun(runId);
    if (!row || row.status !== 'queued' || row.pid) throw new Error('This run has already started or was removed.');
    ({ definition } = row);
    automationId = row.automation_id;
    trigger = row.trigger;
  } else {
    definition = readItem('automations', automationId);
    if (!definition) throw new Error(`There is no automation called “${automationId}”.`);
    if (trigger === 'schedule' && exec('DELETE FROM skips WHERE automation_id = ?', automationId).changes) {
      const id = createRun({ definition, automationId, trigger });
      skipRun(id, 'You asked to skip this one.');
      return getRun(id);
    }
    runId = createRun({ definition, automationId, trigger });
  }
  if (!exec("UPDATE runs SET pid = ?, heartbeat_at = ? WHERE id = ? AND status = 'queued' AND pid IS NULL", process.pid, now(), runId).changes) throw new Error('This run has already started.');

  const control = controller(runId, definition.timeoutMinutes ?? 60);
  try {
    if (!takeLock(automationId, runId)) {
      const someoneWaiting = one("SELECT id FROM runs WHERE automation_id = ? AND status = 'queued' AND pid IS NOT NULL AND id != ?", automationId, runId);
      if (definition.overlap !== 'queue' || someoneWaiting) {
        skipRun(runId, someoneWaiting ? 'Another run was already waiting.' : 'The previous run was still going.');
        return getRun(runId);
      }
      update('runs', { id: runId }, { summary: 'Waiting for the previous run to finish.' });
      while (!control.ended && !takeLock(automationId, runId)) await wait(500);
      if (control.ended) {
        update('runs', { id: runId }, { status: 'cancelled', summary: 'Cancelled while waiting.', finished_at: now() });
        return getRun(runId);
      }
    }
    await execute({ runId, automationId, definition, control });
  } catch (error) {
    update('runs', { id: runId }, { status: 'failed', error: `Hearth hit a problem: ${error.message}`, finished_at: now() });
    exec("UPDATE steps SET status = 'not_run' WHERE run_id = ? AND status IN ('pending', 'running')", runId);
  } finally {
    control.close();
    exec('DELETE FROM locks WHERE run_id = ?', runId);
    clearPrivate(runId);
  }
  return getRun(runId);
}

async function execute({ runId, automationId, definition, control }) {
  const addEvent = (index) => ({ type, title, text }) => exec('INSERT INTO events (run_id, step_idx, at, type, title, text) VALUES (?, ?, ?, ?, ?, ?)', runId, index, now(), type, title ?? null, text ?? null);
  ensureDir(runDir(runId));
  update('runs', { id: runId }, { status: 'running', summary: null, started_at: now(), heartbeat_at: now() });
  control.startClock();
  definition.steps.forEach((step, index) => exec(
    'INSERT INTO steps (run_id, idx, name, type, ref, harness, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    runId, index, stepName(step, definition.items), step.type, step.ref, step.type === 'agent' ? step.harness || definition.harness : null, 'pending',
  ));

  let error = '';
  if (definition.broken) error = definition.broken;
  else if (!definition.items) error = Object.values(automationProblems(definition, { connections: loadConnections() }))[0] ?? '';

  let input = { dir: null, text: '' };
  let resultText = '';
  let softFailure = '';
  const metrics = {};
  let stopEarly = false;

  for (let index = 0; index < definition.steps.length && !error && !control.ended && !stopEarly; index++) {
    const step = definition.steps[index];
    const row = { run_id: runId, idx: index };
    const event = addEvent(index);
    const attempts = step.onFailure === 'retry' ? step.retries + 1 : 1;
    update('steps', row, { status: 'running', started_at: now() });

    for (let attempt = 1; attempt <= attempts; attempt++) {
      update('steps', row, { attempts: attempt });
      if (attempt > 1) event({ type: 'info', text: `Trying again (attempt ${attempt} of ${attempts}).` });
      const gate = control.forStep(index, step.timeoutMinutes);
      let result;
      try {
        result = await runStep({ runId, index, definition, input, control: gate, addEvent: event });
      } catch (problem) {
        result = { error: problem.message, metrics: {}, usage: {}, outcome: 'unknown', summary: '', setup: true };
      } finally { gate.release(); }

      const done = { finished_at: now(), usage: result.usage, child_pid: null, child_mark: null };
      if (result.stopReason === 'cancel' || result.stopReason === 'run-timeout') {
        update('steps', row, { ...done, status: result.stopReason === 'cancel' ? 'cancelled' : 'failed', error: result.stopReason === 'cancel' ? null : 'The whole run reached its time limit.' });
        break;
      }
      if (result.stopReason === 'skip') {
        update('steps', row, { ...done, status: 'skipped', summary: 'You skipped this step.' });
        event({ type: 'info', text: 'Skipped by you.' });
        break;
      }
      if (result.stopReason === 'timeout') result.error = `It didn't finish within ${step.timeoutMinutes} ${step.timeoutMinutes === 1 ? 'minute' : 'minutes'}.`;
      if (!result.error) {
        update('steps', row, { ...done, status: 'succeeded', outcome: result.outcome, summary: result.summary, metrics: result.metrics, error: null });
        Object.assign(metrics, result.metrics);
        input = { dir: result.outputDir, text: result.text };
        if (result.text) resultText = result.text;
        stopEarly = result.stop;
        break;
      }
      event({ type: 'error', text: result.error });
      update('steps', row, { ...done, status: 'failed', error: result.error });
      // A missing program or deleted agent won't fix itself between attempts.
      if (attempt < attempts && !result.setup && !control.ended) {
        for (let waited = 0; waited < 2000 * attempt && !control.ended; waited += 200) await wait(200);
        continue;
      }
      const name = stepName(step, definition.items);
      const message = `${name}: ${result.error}`;
      if (step.onFailure === 'continue') softFailure = `${name} failed, and the run carried on without it.`;
      else error = message;
      break;
    }
  }

  exec("UPDATE steps SET status = 'not_run' WHERE run_id = ? AND status = 'pending'", runId);
  const steps = getSteps(runId);
  const usage = sumUsage(steps);
  if (resultText) writeFileAtomic(path.join(runDir(runId), 'result.md'), `${resultText}\n`);
  const finish = { finished_at: now(), usage, metrics };
  if (control.ended === 'cancel') Object.assign(finish, { status: 'cancelled', summary: 'Cancelled by you.' });
  else if (control.ended === 'run-timeout') Object.assign(finish, { status: 'failed', error: `The run reached its limit of ${definition.timeoutMinutes} minutes.` });
  else if (error) Object.assign(finish, { status: 'failed', error });
  else {
    const { outcome, summary } = runOutcome(steps);
    Object.assign(finish, softFailure ? { status: 'succeeded', outcome: 'review', summary: `${summary ? `${summary} ` : ''}${softFailure}` } : { status: 'succeeded', outcome, summary });
  }
  fs.rmSync(path.join(runDir(runId), 'empty'), { recursive: true, force: true });
  update('runs', { id: runId }, finish);
  if (definition.tryout || finish.status === 'cancelled') return;

  try {
    const sent = await sendRunEmail({ run: getRun(runId), definition, resultText, streak: emptyStreak(automationId) });
    if (sent) addEvent(null)({ type: 'info', text: `Emailed the result to ${definition.notify.to}.` });
  } catch (problem) {
    addEvent(null)({ type: 'error', text: `The email could not be sent: ${problem.message}` });
    const { summary } = getRun(runId);
    update('runs', { id: runId }, { ...(finish.status === 'succeeded' ? { outcome: 'review' } : {}), summary: `${summary ? `${summary} ` : ''}The email could not be sent.` });
  }
}
