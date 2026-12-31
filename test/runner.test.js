import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, before, beforeEach, test } from 'node:test';
import { hearth, sandbox, until, wait } from './helpers.js';

const box = sandbox();
const { readItem, saveItem } = await import('../src/core/definitions.js');
const { continuePoint } = await import('../src/runner/resume.js');
const { all, closeDb, createRun, exec, getRun, getSteps, now, one, update } = await import('../src/core/db.js');
const { saveConnection } = await import('../src/connections/index.js');
const { runAutomation, emptyStreak } = await import('../src/runner/run.js');
const { cancelRun, setSkipNext, skipStep, startRun } = await import('../src/runner/start.js');
const { recover } = await import('../src/runner/recover.js');
const { isAlive } = await import('../src/runner/process.js');
const { stepFolder } = await import('../src/runner/step.js');

const script = (id, code, extra = {}) => saveItem('scripts', id, { name: id, runtime: 'node', code, ...extra });
const automation = (id, steps, extra = {}) => saveItem('automations', id, { name: id, steps, ...extra });
const step = (ref, extra = {}) => ({ type: 'script', ref, name: ref, ...extra });
const ask = (prompt, extra = {}) => ({ type: 'agent', ref: 'helper', name: 'helper', prompt, ...extra });
const work = (runId) => path.join(box.home, 'runs', runId, 'work');
const allFiles = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8')).join('\n');

before(async () => {
  await saveConnection({ name: 'Weather', type: 'apikey', variable: 'TEST_API_KEY', value: 'super"secret/key+42' });
  saveItem('skills', 'shout', { name: 'shout', description: 'Use to shout', instructions: 'Use capitals.' });
  saveItem('agents', 'helper', { name: 'helper', description: 'Helps', instructions: 'Be brief.', permissions: ['read', 'write'], skills: ['shout'], connections: ['weather'] });
  script('hello', `import fs from 'node:fs'; import path from 'node:path';
    fs.writeFileSync(path.join(process.env.HEARTH_OUTPUT_DIR, 'result.md'), 'From script: ' + process.env.HEARTH_INPUT_TOPIC);
    fs.writeFileSync(process.env.HEARTH_OUTCOME_FILE, JSON.stringify({ outcome: 'results', summary: 'Said hello.', metrics: { greetings: 1 } }));`, { inputs: [{ name: 'topic', default: 'tea' }] });
  script('boom', "console.error('It broke badly'); process.exit(3);");
  script('slow', 'setInterval(() => {}, 1000);');
  script('quick', "console.log('done');");
});
beforeEach(() => { exec("UPDATE runs SET status = 'failed' WHERE status IN ('queued', 'running')"); exec('DELETE FROM locks'); });
after(() => { closeDb(); box.cleanup(); });

for (const harness of ['copilot', 'claude']) {
  test(`passes a script's result to an agent running on ${harness}`, async () => {
    automation(`chain-${harness}`, [step('hello', { inputs: { topic: 'coffee' } }), ask('Summarise it.')], { harness });
    const run = await runAutomation(`chain-${harness}`);
    assert.equal(run.status, 'succeeded', run.error);
    assert.equal(run.outcome, 'results');
    assert.equal(run.summary, 'Found two things.');
    assert.deepEqual(run.metrics, { greetings: 1, items: 2 });
    const call = JSON.parse(fs.readFileSync(path.join(work(run.id), 'call.json'), 'utf8'));
    assert.match(call.prompt, /From script: coffee/);
    assert.equal(fs.readFileSync(path.join(box.home, 'runs', run.id, 'result.md'), 'utf8'), '# Found it\n\nTwo things.\n');
    assert.equal(harness === 'copilot' ? run.usage.premiumRequests : run.usage.dollars, harness === 'copilot' ? 1 : 0.5);
  });
}

test('marks a run for review when a tool was not allowed', async () => {
  for (const [harness, fixture] of [['copilot', 'copilot-denied'], ['claude', 'claude-denied']]) {
    automation('denied', [ask(`fixture:${fixture}`)], { harness });
    const run = await runAutomation('denied');
    assert.equal(run.status, 'succeeded', run.error);
    assert.equal(run.outcome, 'review');
    assert.match(run.summary, /wasn't allowed: ran a command/);
  }
});

test('never writes a saved key to logs, events or results', async () => {
  automation('leak', [ask('do:leak')]);
  const run = await runAutomation('leak');
  assert.equal(run.status, 'succeeded', run.error);
  fs.rmSync(path.join(work(run.id), 'call.json'));
  const written = allFiles(path.join(box.home, 'runs', run.id)) + JSON.stringify(all('SELECT * FROM events WHERE run_id = ?', run.id)) + JSON.stringify(run);
  assert.match(written, /•••••/);
  assert.doesNotMatch(written, /super|secret\/key/);
  assert.ok(!written.includes(Buffer.from('super"secret/key+42').toString('base64').slice(0, 20)));
});

test('stops, carries on or tries again after a failed step', async () => {
  automation('stops', [step('boom'), step('quick')]);
  const stopped = await runAutomation('stops');
  assert.equal(stopped.status, 'failed');
  assert.match(stopped.error, /boom: It broke badly/);
  assert.deepEqual(getSteps(stopped.id).map((item) => item.status), ['failed', 'not_run']);

  automation('carries-on', [step('boom', { onFailure: 'continue' }), step('quick')]);
  const carried = await runAutomation('carries-on');
  assert.equal(carried.status, 'succeeded');
  assert.equal(carried.outcome, 'review');

  automation('retries', [step('boom', { onFailure: 'retry', retries: 1 })]);
  const retried = await runAutomation('retries');
  assert.equal(retried.status, 'failed');
  assert.equal(getSteps(retried.id)[0].attempts, 2);
});

test('a script can end the run early when there is nothing to do', async () => {
  script('empty', "import fs from 'node:fs'; fs.writeFileSync(process.env.HEARTH_OUTCOME_FILE, JSON.stringify({ outcome: 'nothing', summary: 'No new files.', stop: true }));");
  automation('early', [step('empty'), ask('Summarise')]);
  const run = await runAutomation('early');
  assert.equal(run.outcome, 'nothing');
  assert.deepEqual(getSteps(run.id).map((item) => item.status), ['succeeded', 'not_run']);
  await runAutomation('early');
  assert.equal(emptyStreak('early'), 2);
});

test('explains a problem with the chosen model', async () => {
  automation('model', [ask('do:fail')]);
  assert.match((await runAutomation('model')).error, /can't use the chosen model/);
});

test('cancelling ends everything the agent started', async () => {
  automation('hang', [ask('do:hang')]);
  const id = startRun({ automationId: 'hang' });
  const file = path.join(work(id), 'grandchild.pid');
  const pid = Number(await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8'), 'grandchild to start'));
  assert.ok(isAlive(pid));
  assert.throws(() => startRun({ automationId: 'hang' }), /already running/);
  cancelRun(id);
  await until(() => getRun(id).status === 'cancelled', 'run to be cancelled');
  await until(() => !isAlive(pid), 'grandchild to end');
  assert.equal(getSteps(id)[0].status, 'cancelled');
  assert.equal(fs.existsSync(path.join(stepFolder(id, 0, 'helper'), 'private')), false);
});

test('skips the current step and carries on', async () => {
  automation('skippable', [step('slow'), step('quick')]);
  const id = startRun({ automationId: 'skippable' });
  await until(() => getSteps(id)[0]?.child_pid, 'step to start');
  skipStep(id, 0);
  await until(() => getRun(id).status === 'succeeded', 'run to finish');
  assert.deepEqual(getSteps(id).map((item) => item.status), ['skipped', 'succeeded']);
});

test('ends a step that takes too long', async () => {
  automation('late', [step('slow', { timeoutMinutes: 0.01 })]);
  const run = await runAutomation('late');
  assert.equal(run.status, 'failed');
  assert.match(run.error, /didn't finish within/);
});

test('a script that leaves a background process behind does not hang the run', async () => {
  script('leftover', "import { spawn } from 'node:child_process'; spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'inherit' }).unref(); console.log('bye'); process.exit(0);");
  automation('leftover', [step('leftover')]);
  const started = Date.now();
  assert.equal((await runAutomation('leftover')).status, 'succeeded');
  assert.ok(Date.now() - started < 8000);
});

test('skips the next scheduled run once', async () => {
  automation('daily', [step('quick')]);
  setSkipNext('daily', true);
  assert.equal((await runAutomation('daily', { trigger: 'schedule' })).status, 'skipped');
  assert.equal((await runAutomation('daily', { trigger: 'schedule' })).status, 'succeeded');
});

test('overlapping runs are skipped, or wait their turn', async () => {
  automation('busy', [step('slow')]);
  const first = hearth('run', 'busy', '--trigger', 'schedule');
  const running = await until(() => one("SELECT * FROM runs WHERE automation_id = 'busy' AND status = 'running'"), 'first run');
  const second = await runAutomation('busy', { trigger: 'schedule' });
  assert.equal(second.status, 'skipped');
  assert.match(second.summary, /still going/);
  first.child.kill('SIGTERM');
  await first.done;
  assert.equal(getRun(running.id).status, process.platform === 'win32' ? 'running' : 'cancelled');

  script('short', 'setTimeout(() => {}, 1500);');
  automation('polite', [step('short')], { overlap: 'queue' });
  const a = hearth('run', 'polite');
  await until(() => one("SELECT id FROM runs WHERE automation_id = 'polite' AND status = 'running'"), 'first polite run');
  const b = hearth('run', 'polite');
  await until(() => one("SELECT id FROM runs WHERE automation_id = 'polite' AND status = 'queued' AND pid IS NOT NULL"), 'second polite run waiting');
  assert.equal((await runAutomation('polite')).summary, 'Another run was already waiting.');
  await Promise.all([a.done, b.done]);
  const [one1, two] = all("SELECT * FROM runs WHERE automation_id = 'polite' AND status = 'succeeded' ORDER BY started_at");
  assert.ok(two.started_at >= one1.finished_at);
});

test('closes a run whose process was killed, and ends what it left running', async () => {
  automation('crash', [step('slow')]);
  const { child, done } = hearth('run', 'crash');
  const row = await until(() => one("SELECT s.*, r.pid FROM steps s JOIN runs r ON r.id = s.run_id WHERE r.automation_id = 'crash' AND s.child_mark IS NOT NULL"), 'step to start');
  child.kill('SIGKILL');
  await done;
  // Windows ends a step together with the process that started it.
  if (process.platform !== 'win32') assert.ok(isAlive(row.child_pid));
  assert.equal(await recover({ recheckMs: 0 }), 1);
  assert.equal(getRun(row.run_id).status, 'failed');
  await until(() => !isAlive(row.child_pid), 'leftover step to end');
});

test('a sleeping computer does not make a healthy run look dead', async () => {
  automation('nap', [step('quick')]);
  const id = createRun({ definition: { name: 'nap', steps: [] }, automationId: 'nap', trigger: 'manual', status: 'running' });
  update('runs', { id }, { pid: process.pid, heartbeat_at: new Date(Date.now() - 3_600_000).toISOString() });
  setTimeout(() => update('runs', { id }, { heartbeat_at: now() }), 50);
  assert.equal(await recover({ recheckMs: 300 }), 0);
  assert.equal(getRun(id).status, 'running');
  await wait(10);
});

const notify = { connection: 'gone', to: 'me@example.com', when: 'problem' };
const emailEvents = (runId) => all('SELECT text FROM events WHERE run_id = ?', runId).filter((event) => /email could not be sent/.test(event.text));

test('an interrupted run still tries to send its email, once', async () => {
  const id = createRun({ definition: { name: 'cut', steps: [], notify }, automationId: 'cut', trigger: 'schedule', status: 'running', pid: spawnSync(process.execPath, ['-e', '']).pid, heartbeat_at: now() });
  await recover({ recheckMs: 0 });
  await recover({ recheckMs: 0 });
  assert.equal(getRun(id).status, 'failed');
  assert.equal(emailEvents(id).length, 1);
});

test('a run that crashes inside Hearth still tries to send its email', async () => {
  const runId = createRun({ definition: { name: 'crash', notify }, automationId: 'crash-inside', trigger: 'schedule' });
  const run = await runAutomation('crash-inside', { runId });
  assert.equal(run.status, 'failed');
  assert.match(run.error, /Hearth hit a problem/);
  assert.equal(emailEvents(runId).length, 1);
});

test('continues a failed run without repeating the steps that worked', async () => {
  script('fetch-once', `import fs from 'node:fs'; import path from 'node:path';
    fs.mkdirSync(process.env.HEARTH_STATE_DIR, { recursive: true });
    fs.appendFileSync(path.join(process.env.HEARTH_STATE_DIR, 'count.txt'), 'seen\\n');
    console.log('Fetched 42 items');`);
  automation('resume-count', [step('fetch-once'), ask('do:fail')]);
  const failed = await runAutomation('resume-count');
  assert.equal(failed.status, 'failed');
  assert.equal(continuePoint(getRun(failed.id)).position, 1);
  automation('resume-count', [step('fetch-once'), ask('Summarise it.')]);
  const newId = startRun({ automationId: 'resume-count', resume: { runId: failed.id, position: 1 } });
  const run = await until(() => { const row = getRun(newId); return row.finished_at && row; }, 'the new run to finish');
  assert.equal(run.status, 'succeeded', run.error);
  assert.equal(fs.readFileSync(path.join(box.home, 'state', 'resume-count', 'count.txt'), 'utf8').split('\n').filter(Boolean).length, 1);
  const call = JSON.parse(fs.readFileSync(path.join(work(run.id), 'call.json'), 'utf8'));
  assert.match(call.prompt, /Fetched 42 items/);
  assert.equal(getSteps(run.id)[0].status, 'succeeded');
  assert.equal(getSteps(run.id)[0].usage, null);
  if (process.platform !== 'win32') await until(() => !isAlive(getRun(newId).pid), 'the runner to end');
});

test('offers to continue only when that is safe', async () => {
  automation('safe-done', [step('quick')]);
  const done = await runAutomation('safe-done');
  assert.equal(done.status, 'succeeded');
  assert.equal(continuePoint(getRun(done.id)), null);

  automation('safe-first', [step('boom')]);
  const first = await runAutomation('safe-first');
  assert.equal(first.status, 'failed');
  assert.equal(continuePoint(getRun(first.id)), null);

  automation('safe-changed', [step('quick'), ask('do:fail')]);
  const changed = await runAutomation('safe-changed');
  assert.equal(changed.status, 'failed');
  automation('safe-changed', [step('hello', { inputs: { topic: 'coffee' } }), ask('do:fail')]);
  assert.equal(continuePoint(getRun(changed.id)), null);

  automation('safe-folder', [step('quick'), ask('do:fail')]);
  const moved = await runAutomation('safe-folder');
  assert.equal(moved.status, 'failed');
  automation('safe-folder', [step('quick'), ask('do:fail')], { folder: box.workspace });
  assert.equal(continuePoint(getRun(moved.id)), null);
});

test('says so when the run to continue from was deleted', async () => {
  automation('gone-test', [step('quick'), ask('Summarise it.')]);
  const definition = { ...readItem('automations', 'gone-test'), resume: { runId: 'gone', position: 1 } };
  const runId = createRun({ definition, automationId: 'gone-test', trigger: 'schedule' });
  const run = await runAutomation('gone-test', { runId });
  assert.equal(run.status, 'failed');
  assert.match(run.error, /earlier run was deleted/);
});
