import fs from 'node:fs';
import path from 'node:path';
import { all, createRun, exec, getRun, getSteps, now, one, transaction, update } from '../core/db.js';
import { MIN_CREDITS, asksFirst, automationProblems, readItem, stepName, withGiven } from '../core/definitions.js';
import { eachStep, hasRepeat, planSlots } from '../core/plan.js';
import { ensureDir, runDir, writeFileAtomic } from '../core/paths.js';
import { loadConnections } from '../connections/index.js';
import { localModelProblem, localModels } from '../harness/local.js';
import { addHistory, changeText, readHistory, runRepeat } from './loop.js';
import { emailRun } from './notify.js';
import { runOutcome, sumUsage } from './outcome.js';
import { isAlive } from './process.js';
import { openPull, preparePull } from './pull.js';
import { projectRoot, projectSetup, setupSummary, setupText } from './project.js';
import { clearPrivate, recover } from './recover.js';
import { carryOver } from './resume.js';
import { modelOf, runStep, stateFolder, stepFolder } from './step.js';
import { SETUP_MINUTES, closeCopy, openCopy, repositoryProblem, runSetup, saveCopy, tidyCopy } from './worktree.js';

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
export async function runAutomation(automationId, { trigger = 'manual', runId, given } = {}) {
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
    if (!definition) throw new Error(`There is no automation called “${automationId}”. “hearth list” shows the ones you have, and you add new ones in the app.`);
    if (asksFirst(definition) && trigger !== 'schedule') {
      definition = withGiven(definition, given);
      const problems = automationProblems(definition, { connections: loadConnections(), starting: true });
      if (Object.keys(problems).length) throw new Error(Object.values(problems)[0]);
    }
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
    await closeCopy(runId).catch(() => {});
    update('runs', { id: runId }, { status: 'failed', error: `Hearth hit a problem: ${error.message}`, finished_at: now() });
    exec("UPDATE steps SET status = 'not_run' WHERE run_id = ? AND status IN ('pending', 'running')", runId);
    await emailRun({ runId, definition });
  } finally {
    control.close();
    exec('DELETE FROM locks WHERE run_id = ?', runId);
    clearPrivate(runId);
  }
  return getRun(runId);
}

/** What this run has used so far, from every attempt of every step. */
const spentBy = (runId, key) => sumUsage(getSteps(runId))[key] ?? 0;
const LIMIT_ERROR = /(credit|budget|spending) (limit|cap)|max-ai-credits|limit you set/i;

/**
 * Works out what one step may still use. Copilot can't be given less than 30 credits, so a round
 * doesn't start with less, and an ordinary step may go slightly over.
 */
function allowance({ runId, definition, step, strict }) {
  const { credits = 0, dollars = 0 } = definition.limits ?? {};
  const harness = step.type === 'agent' ? step.harness || definition.harness : '';
  if (harness === 'claude' && dollars) {
    const left = dollars - spentBy(runId, 'dollars');
    return left > 0.01 ? { dollars: Math.round(left * 100) / 100 } : null;
  }
  const free = harness === 'copilot' && localModels().some((model) => model.id === modelOf(step, definition));
  if (harness === 'copilot' && credits && !free) {
    const left = credits - spentBy(runId, 'credits');
    if (left < (strict ? MIN_CREDITS : 0.01)) return null;
    return { credits: Math.max(MIN_CREDITS, Math.floor(left)) };
  }
  return {};
}

async function execute({ runId, automationId, definition, control }) {
  const addEvent = (index) => ({ type, title, text }) => exec('INSERT INTO events (run_id, step_idx, at, type, title, text) VALUES (?, ?, ?, ?, ?, ?)', runId, index, now(), type, title ?? null, text ?? null);
  ensureDir(runDir(runId));
  update('runs', { id: runId }, { status: 'running', summary: null, started_at: now(), heartbeat_at: now() });
  control.startClock();
  const slots = planSlots(definition);
  // Rounds are added when they start, so a repeat that ends early doesn't leave a list of steps that never ran.
  const addRow = ({ idx, step, round, rounds }) => exec(
    'INSERT OR IGNORE INTO steps (run_id, idx, name, type, ref, harness, status, round, rounds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    runId, idx, stepName(step, definition.items), step.type, step.ref, step.type === 'agent' ? step.harness || definition.harness : null, 'pending', round ?? null, rounds ?? null,
  );
  slots.filter((slot) => !slot.round).forEach(addRow);

  let error = '';
  if (definition.broken) error = definition.broken;
  else if (!definition.items) error = Object.values(automationProblems(definition, { connections: loadConnections(), starting: true }))[0] ?? '';
  // Checked before anything is spent on a plan that a stopped local model could never carry out.
  if (!error) {
    const chosen = new Set(eachStep(definition.steps).filter(({ step }) => step.type === 'agent' && (step.harness || definition.harness) === 'copilot').map(({ step }) => modelOf(step, definition)));
    for (const model of chosen) error ||= await localModelProblem(model);
  }

  let copy = null;
  let input = { dir: null, text: '' };
  let resultText = '';
  let softFailure = '';
  let resultFrom = null;
  const metrics = {};
  const loops = [];
  let stopEarly = false;
  const repeats = hasRepeat(definition);
  const stateDir = repeats ? stateFolder(definition, runId) : null;
  let history = repeats ? readHistory(stateDir) : '';

  if (!error && definition.separateCopy) {
    try {
      const problem = await repositoryProblem(definition.folder);
      if (problem) throw new Error(problem);
      const start = definition.pullRequest ? await preparePull(definition.folder) : null;
      copy = await openCopy({ runId, name: definition.name, folder: definition.folder, start });
      if (start) addEvent(null)({ type: 'info', text: 'Your folder is behind GitHub, so this run starts from the newest version there. Your folder stays as it is.' });
      addEvent(null)({ type: 'info', text: `Working in a separate copy of the project, on the branch ${copy.branch}.${copy.uncommitted ? ` ${copy.uncommitted} uncommitted ${copy.uncommitted === 1 ? 'change' : 'changes'} in your folder ${copy.uncommitted === 1 ? 'is' : 'are'} not part of it.` : ''}` });
      if (definition.setupCommand) {
        addEvent(null)({ type: 'info', text: `Setting up the copy: ${definition.setupCommand}` });
        const gate = control.forStep(-1, SETUP_MINUTES);
        try { await runSetup({ copy, command: definition.setupCommand, stopped: gate.stopped, onOutput: (text) => addEvent(null)({ type: 'output', text }) }); } finally { gate.release(); }
      }
    } catch (problem) { error = problem.message; }
  }
  const cwd = copy?.cwd ?? (definition.folder || ensureDir(path.join(runDir(runId), 'work')));
  const usesProject = definition.projectSetup && Boolean(definition.folder);
  const projectFolder = usesProject && !error ? await projectRoot(cwd) : '';
  let toldAbout = '';

  /** Reads the project's own agent setup again for each step, because an earlier step may have changed it. */
  async function setupFor(step) {
    if (!projectFolder || step.type !== 'agent') return null;
    const setup = await projectSetup({ root: projectFolder, cwd, repo: copy?.repo ?? projectFolder });
    // Claude Code loads a project's skills and agents together with its settings, so not before they are approved.
    if (!setup.approved && (step.harness || definition.harness) === 'claude') Object.assign(setup, { skills: [], agents: [] });
    const text = setupText(setup);
    if (text !== toldAbout) {
      toldAbout = text;
      addEvent(null)({ type: 'info', text });
      update('runs', { id: runId }, { setup: setupSummary(setup) });
    }
    return setup;
  }

  const requirements = definition.given?.requirements;
  const asked = requirements ? [{ title: 'What the user asked for', text: requirements, trusted: true }] : [];

  /** Runs one step with its retries and records it. Says how it went; the caller decides what that means. */
  async function runSlot(slot, given, { retry } = {}) {
    const { idx, step } = slot;
    addRow(slot);
    const row = { run_id: runId, idx };
    const event = addEvent(idx);
    const attempts = (retry ?? (step.onFailure === 'retry' ? step.retries : 0)) + 1;
    const about = [...(given.about ?? [])];
    if (copy) about.push(`You are working in a separate copy of the project, on its own branch: ${copy.root}. Stay inside it. Don’t commit, push, merge, switch branches or publish. Changes are saved for you. This folder is deleted when the run ends, so if you tell the user how to try the work, have them switch to the branch ${copy.branch} in their own project first, and don’t send them to this folder. You can read GitHub issues and pull requests (such as “gh pr list” and “gh pr view”), but don’t open or change any. Pushing, “gh api”, “gh release” and “gh repo” are blocked, and a blocked command stops everything on the same line.`);
    if (copy && definition.pullRequest) about.push('When this run ends, Hearth pushes the branch and opens a pull request itself. The text of the last step becomes its description, and anyone who can see the repository can read it. If you write that text, start it with a “# ” heading that says what changed, in under 70 characters, and leave out private details and folders on this computer.');
    const spent = [];

    for (let attempt = 1; attempt <= attempts; attempt++) {
      const limits = allowance({ runId, definition, step, strict: Boolean(slot.round) });
      if (!limits) {
        if (attempt === 1) update('steps', row, { status: 'not_run' });
        return { status: 'limit', error: 'The run reached its spending limit.' };
      }
      update('steps', row, { status: 'running', attempts: attempt, error: null, ...(attempt === 1 ? { started_at: now() } : {}) });
      if (attempt > 1) event({ type: 'info', text: `Trying again (attempt ${attempt} of ${attempts}).` });
      const gate = control.forStep(idx, step.timeoutMinutes);
      let result;
      try {
        result = await runStep({ runId, index: idx, step, definition, input: { ...given, about, notes: [...asked, ...(given.notes ?? [])] }, cwd, limits, guarded: Boolean(copy), project: await setupFor(step), control: gate, addEvent: event });
      } catch (problem) {
        result = { error: problem.message, metrics: {}, usage: {}, outcome: 'unknown', summary: '', setup: true };
      } finally { gate.release(); }

      spent.push({ usage: result.usage });
      const done = { finished_at: now(), usage: sumUsage(spent), child_pid: null, child_mark: null };
      if (result.stopReason === 'cancel' || result.stopReason === 'run-timeout') {
        update('steps', row, { ...done, status: result.stopReason === 'cancel' ? 'cancelled' : 'failed', error: result.stopReason === 'cancel' ? null : 'The whole run reached its time limit.' });
        return { status: 'ended' };
      }
      if (result.stopReason === 'skip') {
        update('steps', row, { ...done, status: 'skipped', summary: 'You skipped this step.' });
        event({ type: 'info', text: 'Skipped by you.' });
        return { status: 'skipped' };
      }
      if (result.stopReason === 'timeout') result.error = `It didn't finish within ${step.timeoutMinutes} ${step.timeoutMinutes === 1 ? 'minute' : 'minutes'}.`;
      if (!result.error) {
        // A script's printed text is saved nowhere else, and continuing a failed run needs it.
        if (result.text) writeFileAtomic(path.join(stepFolder(runId, idx, stepName(step, definition.items)), 'text.md'), result.text);
        update('steps', row, { ...done, status: 'succeeded', outcome: result.outcome, summary: result.summary, metrics: result.metrics, error: null });
        if (!slot.reviews && !slot.tests) Object.assign(metrics, result.metrics);
        return { ...result, status: 'succeeded', dir: result.outputDir };
      }
      event({ type: 'error', text: result.error });
      update('steps', row, { ...done, status: 'failed', error: result.error });
      if (Object.keys(limits).length && LIMIT_ERROR.test(result.error)) return { status: 'limit', error: result.error };
      // A missing program or deleted agent won't fix itself between attempts.
      if (attempt < attempts && !result.setup && !control.ended) {
        for (let waited = 0; waited < 2000 * attempt && !control.ended; waited += 200) await wait(200);
        if (!control.ended) continue;
      }
      return control.ended ? { status: 'ended' } : { status: 'failed', error: result.error, setup: result.setup };
    }
    return { status: 'ended' };
  }

  if (definition.resume && !error) {
    try {
      const kept = carryOver({ runId, definition, cwd });
      ({ input, resultText, softFailure } = kept);
      if (resultText) resultFrom = 'step';
      Object.assign(metrics, kept.metrics);
      addEvent(null)({ type: 'info', text: `Continuing from step ${definition.resume.position + 1}. The steps before it were not run again.` });
    } catch (problem) { error = problem.message; }
  }

  for (let position = definition.resume?.position ?? 0; position < definition.steps.length && !error && !control.ended && !stopEarly; position++) {
    const step = definition.steps[position];
    const places = slots.filter((slot) => slot.position === position);

    if (step.type === 'repeat') {
      const done = await runRepeat({ runId, step, slots: places, plan: input, definition, copy, control, runSlot, loops, addEvent });
      if (done.error) error = `${done.loop.name}: ${done.error}`;
      if (done.input) input = done.input;
      if (done.text) { resultText = done.text; resultFrom = 'loop'; }
      continue;
    }

    const leads = definition.steps[position + 1]?.type === 'repeat';
    const about = [...(input.about ?? [])];
    if (leads && step.type === 'agent') about.push('What you write is the plan for the next steps, which repeat until a reviewer approves the work. They see only your text, so put everything they need in it. If there is nothing worth doing, use the outcome “nothing” and the run ends here. If the user has to answer something before the work can start safely, write your questions instead of a plan and add "stop": true to the outcome block with the outcome “review”. The run then ends here too.');
    const notes = [...(input.notes ?? [])];
    if (history && step.type === 'agent') { notes.push({ title: 'What earlier runs did', text: `${history}\n\nDon’t repeat this work.` }); history = ''; }

    const result = await runSlot(places[0], { ...input, about, notes });
    const name = stepName(step, definition.items);
    if (result.status === 'succeeded') {
      input = { dir: result.dir, text: result.text };
      if (result.text) { resultText = result.text; resultFrom = 'step'; }
      stopEarly = result.stop || (leads && result.outcome === 'nothing');
    } else if (result.status === 'limit') {
      // A repeat already has something to show for the money, so only its closing step is missing.
      if (loops.length) softFailure = `${name} didn’t run, because the spending limit was reached.`;
      else error = `${name}: ${result.error}`;
      stopEarly = true;
    } else if (result.status === 'failed') {
      if (step.onFailure === 'continue') softFailure = `${name} failed, and the run carried on without it.`;
      else error = `${name}: ${result.error}`;
    }
    if (copy && result.status !== 'ended') {
      const agent = step.type === 'agent' && (definition.items?.[`agents/${step.ref}`] ?? readItem('agents', step.ref));
      if (agent && !agent.permissions?.includes('write')) await tidyCopy(copy);
      else await saveCopy(copy, name);
    }
  }

  const closed = copy && await closeCopy(runId);
  exec("UPDATE steps SET status = 'not_run' WHERE run_id = ? AND status = 'pending'", runId);
  const steps = getSteps(runId);
  const usage = sumUsage(steps);
  const summaryText = [resultText, resultFrom === 'loop' && loops.at(-1)?.reason && `**How it ended:** ${loops.at(-1).reason}`].filter(Boolean).join('\n\n');
  const finish = { finished_at: now(), usage, metrics };
  const unapproved = loops.filter((loop) => loop.ended !== 'approved');
  const ranOut = control.ended === 'run-timeout' && loops.length > 0;
  if (control.ended === 'cancel') Object.assign(finish, { status: 'cancelled', summary: 'Cancelled by you.' });
  else if (control.ended === 'run-timeout' && !ranOut) Object.assign(finish, { status: 'failed', error: `The run reached its limit of ${definition.timeoutMinutes} minutes.` });
  else if (error) Object.assign(finish, { status: 'failed', error });
  else {
    // A plan is not a result: only steps after the last repeat, or else the repeat itself, speak for the run.
    const lastRound = loops.length ? slots.findLast((slot) => slot.round).idx : -1;
    let { outcome, summary } = runOutcome(steps.filter((row) => !row.round && row.idx > lastRound));
    if (loops.length) {
      const after = steps.some((row) => !row.round && row.idx > lastRound && row.status === 'succeeded' && row.summary);
      const reason = loops.map((loop) => loop.reason).join(' ');
      if (!after) summary = reason;
      else if (unapproved.length) summary = `${reason} ${summary}`;
      if (unapproved.length) outcome = 'review';
      else if (!after || outcome === 'unknown') outcome = 'results';
      if (ranOut && !unapproved.length) { outcome = 'review'; softFailure = 'The run reached its time limit before the last step finished.'; }
    }
    if (closed?.problem) { outcome = 'review'; summary = `${summary} ${closed.problem}`.trim(); }
    Object.assign(finish, softFailure ? { status: 'succeeded', outcome: 'review', summary: `${summary ? `${summary} ` : ''}${softFailure}` } : { status: 'succeeded', outcome, summary });
  }
  if (definition.pullRequest && closed?.commits && !closed.problem && finish.status === 'succeeded') {
    const draft = unapproved.length > 0 || Boolean(softFailure) || (repeats && !loops.length);
    try {
      const pull = await openPull({ copy: closed, name: definition.name, runId, text: summaryText, draft, note: draft && `**Not finished:** ${[...unapproved.map((loop) => loop.reason), softFailure].filter(Boolean).join(' ') || 'This work was not reviewed.'}` });
      addEvent(null)({ type: 'info', text: `Opened a ${pull.draft ? 'draft ' : ''}pull request: ${pull.url}` });
    } catch (problem) {
      closed.pullProblem = problem.message;
      update('runs', { id: runId }, { copy: closed });
      addEvent(null)({ type: 'error', text: `The pull request could not be opened. ${problem.message}` });
      Object.assign(finish, { outcome: 'review', summary: `${finish.summary ? `${finish.summary} ` : ''}The pull request could not be opened. ${problem.message}` });
    }
  }
  const text = [summaryText, closed && whereChangesAre(closed)].filter(Boolean).join('\n\n');
  if (text) {
    writeFileAtomic(path.join(runDir(runId), 'result.md'), `${text}\n`);
    finish.result = text.slice(0, 200_000);
  }
  if (loops.length && definition.id && finish.status !== 'cancelled') addHistory(stateDir, { loops, summary: finish.summary ?? finish.error, branch: closed && !closed.removed && closed.branch, pull: closed?.pull?.url });
  fs.rmSync(path.join(runDir(runId), 'empty'), { recursive: true, force: true });
  update('runs', { id: runId }, finish);
  if (definition.tryout || finish.status === 'cancelled') return;

  await emailRun({ runId, definition, resultText: text, streak: emptyStreak(automationId) });
}

function whereChangesAre(copy) {
  if (copy.removed) return '## Where the changes are\n\nNo files were changed, so no branch was kept.';
  if (copy.problem) return `## Where the changes are\n\n${copy.problem}`;
  return `## Where the changes are\n\nOn the branch \`${copy.branch}\` in \`${copy.repo}\`. ${copy.pull ? `${copy.pull.draft ? 'Draft pull request' : 'Pull request'}: ${copy.pull.url}. Nothing was merged.` : copy.pushed ? 'The branch was pushed. Nothing was merged.' : 'Nothing was merged or pushed.'} ${changeText(copy.changes)}.\n\nTo see them: \`git diff ${copy.base.slice(0, 10)}...${copy.branch}\``;
}
