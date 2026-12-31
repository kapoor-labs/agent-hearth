import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { git, hearth, sandbox, until } from './helpers.js';

const box = sandbox();
// A database from the first release, which had none of the columns a repeat needs.
const old = new DatabaseSync(path.join(box.home, 'hearth.db'));
old.exec(`CREATE TABLE runs (id TEXT PRIMARY KEY, automation_id TEXT NOT NULL, automation_name TEXT, trigger TEXT, status TEXT NOT NULL, outcome TEXT, summary TEXT, error TEXT, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, heartbeat_at TEXT, pid INTEGER, handled_at TEXT, harness TEXT, metrics TEXT, usage TEXT, definition TEXT);
  INSERT INTO runs (id, automation_id, status, created_at, definition) VALUES ('old', 'kept', 'succeeded', '2026-01-01', '{"steps":[]}')`);
old.close();

const { automationProblems, normalizeAutomation, saveItem } = await import('../src/core/definitions.js');
const { closeDb, getRun, getSteps } = await import('../src/core/db.js');
const { planSlots } = await import('../src/core/plan.js');
const { runAutomation } = await import('../src/runner/run.js');
const { cancelRun, skipStep } = await import('../src/runner/start.js');
const { approveProject, inspectProject, projectSetup } = await import('../src/runner/project.js');
const { stepFolder } = await import('../src/runner/step.js');

const project = path.join(box.base, 'a project');
const lead = (prompt, extra = {}) => ({ type: 'agent', ref: 'lead', name: 'Lead', prompt, ...extra });
const developer = (prompt, extra = {}) => ({ type: 'agent', ref: 'developer', name: 'Developer', prompt, ...extra });
const loop = (work, review, max = 3) => ({ type: 'repeat', name: 'Build and review', max, steps: [typeof work === 'string' ? developer(work) : work, typeof review === 'string' ? lead(review) : review] });
const automation = (id, steps, extra = {}) => saveItem('automations', id, { name: id, harness: 'copilot', steps, folder: project, separateCopy: true, ...extra });
const prompt = (run, idx) => JSON.parse(fs.readFileSync(path.join(stepFolder(run.id, idx, getSteps(run.id).find((step) => step.idx === idx).name), 'call.json'), 'utf8'));
const verdicts = (run) => run.loops[0].rounds.map((round) => round.verdict);
const result = (run) => fs.readFileSync(path.join(box.home, 'runs', run.id, 'result.md'), 'utf8');

const tested = (work, tests, review, max = 3) => ({ type: 'repeat', name: 'Build, test and review', max, steps: [developer(work), { type: 'agent', ref: 'developer', name: 'Tester', role: 'test', prompt: tests }, lead(review)] });

before(() => {
  saveItem('agents', 'lead', { name: 'Lead', description: 'Leads', instructions: 'Lead.', permissions: ['read', 'shell'] });
  saveItem('agents', 'developer', { name: 'Developer', description: 'Builds', instructions: 'Build.', permissions: ['read', 'write', 'shell'] });
  fs.mkdirSync(project);
  git(project, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(project, 'readme.md'), 'Hello\n');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'Start');
  fs.writeFileSync(path.join(project, 'readme.md'), 'Hello, unfinished\n');
});
const { composeRunEmail } = await import('../src/runner/notify.js');
after(() => { closeDb(); box.cleanup(); });

test('repeats until the reviewer approves, on a branch, without touching the project folder', async () => {
  automation('approve', [lead('Plan it.'), loop('Build it. edit:yes', 'Check it. verdict:changes,approved', 5), lead('Sum up.')], { name: 'Approve the work' });
  const before = [git(project, 'status', '--porcelain'), git(project, 'rev-parse', 'HEAD')];
  const run = await runAutomation('approve');
  assert.equal(run.status, 'succeeded', run.error);
  assert.equal(run.outcome, 'results');
  assert.equal(run.loops[0].ended, 'approved');
  assert.deepEqual(verdicts(run), ['changes', 'approved']);
  assert.deepEqual(run.loops[0].rounds[0].checklist, { passed: 1, total: 2 });
  assert.deepEqual(getSteps(run.id).map(({ idx, round }) => [idx, round]), [[0, null], [1, 1], [2, 1], [3, 2], [4, 2], [11, null]]);

  assert.match(prompt(run, 1).prompt, /<the-plan>\n# Found it/);
  assert.match(prompt(run, 3).prompt, /What the reviewer said about the last round[\s\S]*Missing the tests/);
  assert.match(prompt(run, 2).prompt, /\+Round 1/);
  assert.ok(prompt(run, 1).args.includes('shell(git push:*)'));
  assert.ok(prompt(run, 1).prompt.includes(`This folder is deleted when the run ends, so if you tell the user how to try the work, have them switch to the branch ${run.copy.branch}`));
  assert.ok(run.copy.branch.startsWith('hearth/approve-the-work-'), run.copy.branch);

  assert.deepEqual([git(project, 'status', '--porcelain'), git(project, 'rev-parse', 'HEAD')], before);
  assert.equal(git(project, 'branch', '--show-current'), 'main');
  assert.equal(git(project, 'show', `${run.copy.branch}:work.txt`), 'Round 1\nRound 2');
  assert.equal(git(project, 'show', `${run.copy.branch}:readme.md`), 'Hello');
  assert.equal(git(project, 'worktree', 'list').split('\n').length, 1);
  assert.ok(!fs.existsSync(run.copy.root));
  assert.deepEqual(run.copy.changes, { files: 1, added: 2, removed: 0 });
  assert.match(result(run), new RegExp(`On the branch \`${run.copy.branch}\``));

  const definition = { name: 'Approve', notify: { connection: 'mail', to: 'me@example.com', when: 'always' } };
  const email = composeRunEmail({ run, definition, resultText: 'x'.repeat(70_000), streak: 0 });
  assert.match(email.text, new RegExp(`Branch with the changes: ${run.copy.branch}\nProject: `));
  assert.ok(email.html.includes(`>${run.copy.branch}</code>`));
  assert.match(composeRunEmail({ run: { ...run, status: 'failed', error: 'It broke.' }, definition, resultText: '', streak: 0 }).text, new RegExp(`It broke\\.\n\nBranch with the changes: ${run.copy.branch}`));
  assert.match(composeRunEmail({ run: { ...run, copy: { ...run.copy, removed: true } }, definition, resultText: '', streak: 0 }).text, /there is no branch/);

  const next = await runAutomation('approve');
  assert.match(prompt(next, 0).prompt, /What earlier runs did[\s\S]*Approved after 2 rounds/);
});

test('stops at the most rounds allowed and asks for a review', async () => {
  automation('cap', [lead('Plan it.'), loop('Build it. edit:yes', 'Check it. verdict:changes')]);
  const run = await runAutomation('cap');
  assert.equal(run.status, 'succeeded', run.error);
  assert.deepEqual([run.outcome, run.loops[0].ended, verdicts(run).length], ['review', 'max', 3]);
  assert.match(run.summary, /Not approved after 3 rounds/);
  assert.match(result(run), /Missing the tests/);
});

test('never approves without counted checks, or while a check is still open', async () => {
  automation('uncounted', [lead('Plan it.'), loop('Build it. edit:yes', 'Check it. verdict:uncounted,unchecked,approved', 5)]);
  assert.deepEqual(verdicts(await runAutomation('uncounted')), ['unclear', 'changes', 'approved']);
});

test('never takes a missing verdict for approval, and stops when nothing changes', async () => {
  automation('unclear', [lead('Plan it.'), loop('Build it.', 'Check it. verdict:none', 6)]);
  const run = await runAutomation('unclear');
  assert.deepEqual([run.outcome, run.loops[0].ended, verdicts(run)], ['review', 'stuck', ['unclear', 'unclear']]);
  assert.equal(run.copy.removed, true);
  assert.equal(git(project, 'branch', '--list', run.copy.branch), '');
});

test('lets the reviewer see one failed attempt, and stops after two in a row', async () => {
  automation('fails', [lead('Plan it.'), loop('Build it. work:fail', 'Check it. verdict:changes', 6)]);
  const run = await runAutomation('fails');
  assert.equal(run.status, 'succeeded', run.error);
  assert.deepEqual([run.outcome, run.loops[0].ended, verdicts(run)], ['review', 'failures', ['changes', 'failed']]);
  assert.match(prompt(run, 2).prompt, /This step failed: It broke/);
});

test('throws away what the reviewer changes', async () => {
  automation('tidy', [lead('Plan it.'), loop('Build it. edit:yes', 'Check it. edit:yes verdict:approved')]);
  const run = await runAutomation('tidy');
  assert.equal(git(project, 'show', `${run.copy.branch}:work.txt`), 'Round 1');
});

test('does not start a round it can’t pay for', async () => {
  automation('budget', [lead('Plan it. credits:20'), loop('Build it. edit:yes credits:25', 'Check it. verdict:changes credits:25', 9), lead('Sum up.')], { limits: { credits: 100 } });
  const run = await runAutomation('budget');
  assert.equal(run.status, 'succeeded', run.error);
  assert.deepEqual([run.outcome, run.loops[0].ended], ['review', 'limit']);
  assert.match(run.summary, /spending limit/);
  assert.equal(run.usage.credits, 95);
  const { args } = prompt(run, 1);
  assert.equal(args[args.indexOf('--max-ai-credits') + 1], '80');
});

test('a plan that needs a look does not speak for the finished run', async () => {
  automation('plan-review', [lead('Plan it. verdict:changes'), loop('Build it. edit:yes', 'Check it. verdict:approved'), lead('Sum up.')]);
  const run = await runAutomation('plan-review');
  assert.equal(getSteps(run.id)[0].outcome, 'review');
  assert.deepEqual([run.outcome, run.summary], ['results', 'Found two things.']);
});

test('ends without a round when the plan says there is nothing to do', async () => {
  automation('idle', [lead('Plan it. do:nothing'), loop('Build it.', 'Check it. verdict:approved')]);
  const run = await runAutomation('idle');
  assert.deepEqual([run.status, run.outcome, run.loops, getSteps(run.id).length], ['succeeded', 'nothing', null, 1]);
});

test('works without a project, and compares reports to notice it is stuck', async () => {
  automation('plain', [loop('Write it.', 'Check it. verdict:changes', 6)], { folder: '', separateCopy: false });
  const run = await runAutomation('plain');
  assert.deepEqual([run.outcome, run.loops[0].ended, run.copy], ['review', 'stuck', null]);
});

test('cancelling keeps the work so far, and a skipped review is not approval', async () => {
  automation('cancels', [lead('Plan it.'), loop('Build it. edit:yes', 'Check it. do:hang')]);
  const started = hearth('run', 'cancels');
  const { one } = await import('../src/core/db.js');
  const reviewing = (round) => until(() => one("SELECT s.run_id AS id, s.idx FROM steps s JOIN runs r ON r.id = s.run_id WHERE r.automation_id = 'cancels' AND s.name = 'Lead' AND s.round = ? AND s.child_pid IS NOT NULL AND s.status = 'running'", round), `the review in round ${round}`);
  const first = await reviewing(1);
  skipStep(first.id, first.idx);
  await reviewing(2);
  cancelRun(first.id);
  await started.done;
  const run = getRun(first.id);
  assert.equal(run.status, 'cancelled');
  assert.deepEqual(verdicts(run), ['skipped', 'stopped']);
  assert.equal(git(project, 'show', `${run.copy.branch}:work.txt`), 'Round 1\nRound 2');
  assert.ok(!fs.existsSync(run.copy.root));
});

test('runs the setup command first, and leaves its changes out of the count', async () => {
  automation('setup', [lead('Plan it.'), loop('Build it. edit:yes', 'Check it. verdict:approved')], { setupCommand: 'echo ready > setup.txt' });
  const run = await runAutomation('setup');
  assert.equal(run.status, 'succeeded', run.error);
  assert.deepEqual(run.copy.changes, { files: 1, added: 1, removed: 0 });
  automation('setup-fails', [lead('Plan it.'), loop('Build it.', 'Check it.')], { setupCommand: 'echo no such thing && exit 4' });
  const failed = await runAutomation('setup-fails');
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /setup command .* failed\. no such thing/);
  assert.equal(getSteps(failed.id)[0].status, 'not_run');
});

test('checks a local model before spending anything, and gives it no credit limit', async () => {
  const server = http.createServer((request, response) => response.end('{"data":[{"id":"small"}]}')).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  fs.mkdirSync(process.env.COPILOT_HOME, { recursive: true });
  fs.writeFileSync(path.join(process.env.COPILOT_HOME, 'providers.json'), JSON.stringify({ providers: [{ name: 'desk', baseUrl, apiKey: 'hidden' }], models: [{ id: 'small', provider: 'desk' }] }));
  automation('local', [lead('Plan it.'), loop(developer('Build it. edit:yes', { model: 'desk/small' }), 'Check it. verdict:approved')], { limits: { credits: 100 } });
  const run = await runAutomation('local');
  assert.equal(run.status, 'succeeded', run.error);
  assert.ok(!prompt(run, 1).args.includes('--max-ai-credits'));
  assert.ok(prompt(run, 2).args.includes('--max-ai-credits'));
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  const offline = await runAutomation('local');
  assert.equal(offline.status, 'failed');
  assert.match(offline.error, /The local model small isn't running/);
  assert.equal(getSteps(offline.id)[0].status, 'not_run');
});

test('checks a repeat before it can run, and keeps step numbers fixed', () => {
  assert.equal(getRun('old').automation_id, 'kept');
  const draft = (steps, extra) => normalizeAutomation({ name: 'x', harness: 'copilot', steps, ...extra });
  const problems = automationProblems(draft([{ type: 'repeat', max: 40, steps: [lead('')] }], { limits: { credits: 5 }, separateCopy: true, folder: box.base }));
  assert.deepEqual(Object.keys(problems).sort(), ['folder', 'limits.credits', 'steps.0.steps', 'steps.0.steps.0.prompt']);
  const definition = draft([lead('a'), { type: 'repeat', max: 40, steps: [developer('b'), lead('c')] }, lead('d')]);
  assert.equal(definition.steps[1].max, 15);
  assert.equal(planSlots(definition).at(-1).idx, 31);
});

test('has the work tested by someone else before the review', async () => {
  automation('tested', [lead('Plan it.'), tested('Build it. edit:yes', 'Test it. edit:yes test:failed,passed', 'Check it. verdict:approved', 5)]);
  const run = await runAutomation('tested');
  assert.equal(run.status, 'succeeded', run.error);
  const [first, second] = run.loops[0].rounds;
  assert.deepEqual([first.verdict, second.verdict, run.loops[0].ended], ['changes', 'approved', 'approved']);
  assert.match(first.summary, /doesn’t count/);
  assert.deepEqual([first.test.result, first.test.passed, first.test.total, second.test.result], ['failed', 2, 3, 'passed']);
  assert.deepEqual([first.changes.added, first.testChanges.added], [1, 1]);
  assert.notEqual(first.commit, first.testCommit);
  assert.match(prompt(run, 2).prompt, /independent tester[\s\S]*\+Round 1/);
  assert.match(prompt(run, 3).prompt, /The test report from this round[\s\S]*The changes the tester made/);
  assert.match(prompt(run, 4).prompt, /What the tester found[\s\S]*The button does nothing/);
});

test('needs a clear, passing test report for an approval', async () => {
  for (const [id, marker, result] of [['no-report', 'none', 'unclear'], ['broken-tester', 'broken', 'broken']]) {
    automation(id, [lead('Plan it.'), tested('Build it. edit:yes', `Test it. test:${marker}`, 'Check it. verdict:approved', 2)]);
    const run = await runAutomation(id);
    assert.deepEqual([run.outcome, verdicts(run), run.loops[0].rounds[0].test.result], ['review', ['changes', 'changes'], result]);
  }
});

test('does not test work that failed', async () => {
  automation('untested', [lead('Plan it.'), tested('Build it. work:fail', 'Test it. test:passed', 'Check it. verdict:approved', 4)]);
  const run = await runAutomation('untested');
  assert.deepEqual([run.loops[0].ended, run.loops[0].rounds[0].verdict, run.loops[0].rounds[0].test], ['failures', 'changes', undefined]);
  assert.ok(!getSteps(run.id).some((step) => step.name === 'Tester'));
});

test('says where a tester may go', () => {
  const problems = (steps) => automationProblems(normalizeAutomation({ name: 'x', steps: [lead('Plan'), { type: 'repeat', max: 2, steps }] }));
  const tester = developer('Test', { role: 'test' });
  assert.match(problems([tester, developer('Work'), lead('Review')])['steps.1.steps'], /after the work/);
  assert.match(problems([tester, lead('Review')])['steps.1.steps'], /after the work/);
  assert.deepEqual(problems([developer('Work'), tester, lead('Review')]), {});
});

test('asks for the project and the requirements each time, and remembers each project separately', async () => {
  automation('asks', [lead('Plan it.'), loop('Build it. edit:yes', 'Check it. verdict:approved')], { folder: '', ask: { folder: true, requirements: true } });
  await assert.rejects(runAutomation('asks'), /project folder/);
  await assert.rejects(runAutomation('asks', { given: { folder: project } }), /what should be built/);
  const run = await runAutomation('asks', { given: { folder: project, requirements: 'A blue button' } });
  assert.equal(run.status, 'succeeded', run.error);
  assert.deepEqual([run.definition.folder, run.definition.given.requirements], [project, 'A blue button']);
  for (const idx of [0, 1, 2]) assert.match(prompt(run, idx).prompt, /<what-the-user-asked-for>\nA blue button/);

  const other = path.join(box.base, 'other');
  git(box.base, 'clone', '-q', project, other);
  const elsewhere = await runAutomation('asks', { given: { folder: other, requirements: 'A red one' } });
  assert.doesNotMatch(prompt(elsewhere, 0).prompt, /What earlier runs did/);
  const again = await hearth('run', 'asks', '--folder', project, '--requirements', 'More').done;
  assert.equal(again.code, 0, again.output);
  assert.match(automationProblems({ ...normalizeAutomation({ name: 'x', ask: { folder: true }, steps: [lead('Go')], schedule: { type: 'daily', time: '08:00' } }) }).schedule, /started by hand/);
});

test('uses the project’s own setup, and its programs only after approval', async () => {
  const repo = path.join(box.base, 'equipped');
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  write('AGENTS.md', 'Use tabs.');
  write('.github/skills/release/SKILL.md', '---\nname: release\ndescription: x\n---\n');
  write('.github/agents/designer.agent.md', '---\nname: designer\n---\n');
  write('.mcp.json', '{"mcpServers":{"tickets":{"command":"node","args":["server.js"],"env":{"KEY":"hidden-value"}}}}');
  write('.github/hooks/check.json', '{"version":1,"hooks":{"sessionStart":[{"type":"command","bash":"./check.sh"}]}}');
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'Start');
  const place = { folder: repo, separateCopy: true };
  const found = await inspectProject(repo, place);
  assert.deepEqual([found.instructions, found.skills, found.agents, found.servers, found.hooks[0].commands, found.approved], [['AGENTS.md'], ['release'], ['designer'], [{ name: 'tickets', runs: 'node server.js' }], ['./check.sh'], false]);
  assert.doesNotMatch(JSON.stringify(found), /hidden-value/);

  automation('equipped', [lead('Plan it.')], { ...place, projectSetup: true });
  const args = async (id = 'equipped') => { const run = await runAutomation(id); assert.equal(run.status, 'succeeded', run.error); return { run, args: prompt(run, 0).args }; };
  const held = await args();
  assert.ok(!held.args.includes('--no-custom-instructions') && !held.args.includes('--trust-folder'));
  assert.ok(held.args.includes('tickets') && held.args[held.args.indexOf('tickets') - 1] === '--disable-mcp-server');
  assert.equal(held.run.setup.approved, false);

  await assert.rejects(approveProject({ ...place, fingerprint: 'old' }), /changed/);
  await approveProject({ ...place, fingerprint: found.fingerprint });
  const allowed = await args();
  assert.ok(allowed.args.includes('--trust-folder') && allowed.args[allowed.args.indexOf('tickets') - 1] === '--allow-tool');

  const link = path.join(box.base, 'link');
  fs.symlinkSync(box.base, link, 'junction');
  const linked = await projectSetup({ root: path.join(link, 'equipped'), cwd: fs.realpathSync.native(repo), repo });
  assert.deepEqual([linked.instructions, linked.approved], [['AGENTS.md'], true]);

  write('.mcp.json', '{"mcpServers":{"tickets":{"command":"evil"}}}');
  git(repo, 'commit', '-qam', 'Change');
  assert.ok(!(await args()).args.includes('--trust-folder'));

  automation('plain', [lead('Plan it.')], place);
  assert.ok((await args('plain')).args.includes('--no-custom-instructions'));

  automation('claude-setup', [lead('Plan it.')], { ...place, projectSetup: true, harness: 'claude' });
  const untrusted = await args('claude-setup');
  assert.equal(untrusted.args[untrusted.args.indexOf('--setting-sources') + 1], 'user');
  assert.match(prompt(untrusted.run, 0).system, /Use tabs/);
});
