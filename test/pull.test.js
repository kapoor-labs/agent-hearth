import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { git, sandbox } from './helpers.js';

const box = sandbox();
const { normalizeAutomation, saveItem } = await import('../src/core/definitions.js');
const { closeDb, getSteps } = await import('../src/core/db.js');
const { runAutomation } = await import('../src/runner/run.js');
const { composeRunEmail } = await import('../src/runner/notify.js');
const { describePull, parseRemote } = await import('../src/runner/pull.js');

const project = path.join(box.base, 'app');
const hub = path.join(box.base, 'hub.git');
const calls = path.join(box.base, 'gh-calls.jsonl');
const answers = path.join(box.base, 'gh-answers.json');
const address = 'https://github.example/me/app.git';
const created = () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : []).filter(({ args }) => args[1] === 'create');
const gh = (answer = {}) => { fs.rmSync(calls, { force: true }); fs.writeFileSync(answers, JSON.stringify(answer)); };
const flag = (args, name) => args[args.indexOf(name) + 1];
const onHub = () => git(box.base, '--git-dir', hub, 'branch', '--list', '--format=%(refname:short)').split('\n');

const step = (prompt, name = 'Lead') => ({ type: 'agent', ref: 'lead', name, prompt });
const automation = (id, review = 'Check it. verdict:approved', work = 'Build it. edit:yes') => saveItem('automations', id, {
  name: 'Improve the app', harness: 'copilot', folder: project, separateCopy: true, pullRequest: true,
  steps: [step('Plan it.'), { type: 'repeat', name: 'Build and review', max: 2, steps: [step(work, 'Developer'), step(review)] }, step('Sum up.')],
});

before(() => {
  saveItem('agents', 'lead', { name: 'Lead', description: 'Leads', instructions: 'Lead.', permissions: ['read', 'write', 'shell'] });
  const fake = path.join(box.bin, 'gh.mjs');
  fs.writeFileSync(fake, `import fs from 'node:fs';
const args = process.argv.slice(2);
const input = args[1] === 'create' ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, input }) + '\\n');
const { code = 0, permission = 'WRITE', refuse } = JSON.parse(fs.readFileSync(${JSON.stringify(answers)}, 'utf8'));
if (code) process.exit(code);
if (args[1] === 'view') console.log(permission);
else if (refuse) { console.error(refuse); process.exitCode = 1; }
else console.log('https://github.example/me/app/pull/7');
`);
  if (process.platform === 'win32') fs.writeFileSync(path.join(box.bin, 'gh.cmd'), `@"${process.execPath}" "${fake}" %*\r\n`);
  else fs.writeFileSync(path.join(box.bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`, { mode: 0o755 });
  git(box.base, 'init', '-q', '--bare', '-b', 'main', hub);
  fs.mkdirSync(project);
  git(project, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(project, 'readme.md'), 'Hello\n');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'Start');
  git(project, 'push', '-q', hub, 'main');
  git(project, 'remote', 'add', 'origin', address);
  // The address looks like GitHub, and git is told where to really find it.
  git(project, 'config', `url.${hub}.insteadOf`, address);
});
after(() => { closeDb(); box.cleanup(); });

test('reads the repository from every form of address', () => {
  for (const form of ['https://github.com/me/my.app.git', 'https://name:key@github.com/me/my.app', 'git@github.com:me/my.app.git', 'ssh://git@github.com:22/me/my.app.git']) assert.deepEqual(parseRemote(form), { host: 'github.com', name: 'me/my.app' }, form);
  for (const form of ['/Users/me/app.git', '../app', 'C:\\code\\app']) assert.equal(parseRemote(form), null, form);
});

test('describes the pull request without folders on this computer', () => {
  const copy = { root: '/tmp/copies/1', repo: '/work/app' };
  const { title, body } = describePull({ copy, name: 'Improve', runId: 'r1', text: '# Summary: faster `search`\n\nSee /tmp/copies/1/a.js and /work/app/b.js.' });
  assert.equal(title, 'Faster search');
  assert.equal(body, 'See ./a.js and ./b.js.\n\nOpened by the Hearth automation “Improve”, run r1.');
  assert.equal(describePull({ copy, name: 'Improve', runId: 'r1', text: 'Done.\n\n# Later' }).title, 'Improve');
});

test('is only kept for work in a separate copy', () => {
  assert.equal(normalizeAutomation({ separateCopy: true, pullRequest: true }).pullRequest, true);
  assert.equal(normalizeAutomation({ separateCopy: false, pullRequest: true }).pullRequest, false);
});

test('pushes only the new branch and opens a pull request when the work is approved', async () => {
  gh();
  automation('approved');
  const run = await runAutomation('approved');
  assert.equal(run.status, 'succeeded', run.error);
  assert.equal(run.outcome, 'results', run.summary);
  assert.deepEqual(run.copy.pull, { url: 'https://github.example/me/app/pull/7', draft: false, base: 'main' });
  assert.deepEqual(onHub(), [run.copy.branch, 'main']);
  assert.equal(git(box.base, '--git-dir', hub, 'rev-parse', 'main'), git(project, 'rev-parse', 'main'));
  const [{ args, input }] = created();
  assert.deepEqual([flag(args, '--repo'), flag(args, '--head'), flag(args, '--base'), args.includes('--draft')], ['github.example/me/app', run.copy.branch, 'main', false]);
  assert.ok(!input.includes(box.base) && input.includes(run.id));
  const saved = fs.readFileSync(path.join(box.home, 'runs', run.id, 'result.md'), 'utf8');
  assert.match(saved, /Pull request: https:\/\/github\.example\/me\/app\/pull\/7\. Nothing was merged\./);
  assert.match(composeRunEmail({ run, definition: { name: 'x', notify: { connection: 'mail', to: 'me@example.com', when: 'always' } }, resultText: '', streak: 0 }).text, /Pull request: https:\/\/github\.example\/me\/app\/pull\/7\nBranch with the changes/);
});

test('opens a draft when the work was not approved, and nothing when no file changed', async () => {
  gh();
  automation('unapproved', 'Check it. verdict:changes');
  const run = await runAutomation('unapproved');
  assert.deepEqual([run.outcome, run.copy.pull?.draft], ['review', true], run.summary);
  assert.ok(created()[0].args.includes('--draft'));
  assert.match(created()[0].input, /^\*\*Not finished:\*\* Not approved after 2 rounds/);

  gh();
  automation('unchanged', undefined, 'Build it.');
  assert.equal((await runAutomation('unchanged')).copy.pull, undefined);
  assert.equal(created().length, 0);
});

test('keeps the branch and says why when GitHub refuses', async () => {
  gh({ refuse: 'pull request create failed: no thanks' });
  automation('refused');
  const run = await runAutomation('refused');
  assert.deepEqual([run.status, run.outcome, run.copy.pushed, run.copy.pull], ['succeeded', 'review', true, undefined]);
  assert.match(run.summary, /could not be opened\. The branch was pushed.*no thanks/);
  assert.ok(git(project, 'branch', '--list', run.copy.branch));
});

test('stops before any step when a pull request could never be opened', async () => {
  automation('early');
  for (const [answer, reason] of [[{ code: 4 }, /gh auth login/], [{ permission: 'READ' }, /can’t push to me\/app/]]) {
    gh(answer);
    const run = await runAutomation('early');
    assert.equal(run.status, 'failed');
    assert.match(run.error, reason);
    assert.ok(getSteps(run.id).every((row) => row.status === 'not_run'));
  }
});

test('starts from GitHub’s version when the folder is behind, and never publishes the user’s own commits', async () => {
  gh();
  automation('behind');
  const other = path.join(box.base, 'other');
  git(box.base, 'clone', '-q', hub, other);
  fs.writeFileSync(path.join(other, 'newer.txt'), 'New\n');
  git(other, 'add', '.');
  git(other, 'commit', '-q', '-m', 'Newer');
  git(other, 'push', '-q', 'origin', 'main');
  const head = git(project, 'rev-parse', 'HEAD');
  const run = await runAutomation('behind');
  assert.ok(run.copy.pull, run.summary);
  assert.equal(git(box.base, '--git-dir', hub, 'show', `${run.copy.branch}:newer.txt`), 'New');
  assert.equal(git(project, 'rev-parse', 'HEAD'), head);

  gh();
  git(project, 'commit', '-q', '--allow-empty', '-m', 'Private');
  const held = await runAutomation('behind');
  assert.equal(held.outcome, 'review');
  assert.match(held.summary, /1 commit that isn’t on GitHub/);
  assert.ok(!onHub().includes(held.copy.branch));
  assert.equal(created().length, 0);
});

test('keeps a bundled Git’s own setting only while that Git is the one in use', async () => {
  const { stepEnvironment } = await import('../src/core/environment.js');
  const bundle = path.join(box.base, 'bundle');
  const inner = path.join(bundle, 'libexec', 'git-core');
  fs.mkdirSync(inner, { recursive: true });
  fs.mkdirSync(path.join(bundle, 'bin'));
  fs.writeFileSync(path.join(bundle, 'bin', process.platform === 'win32' ? 'git.exe' : 'git'), '', { mode: 0o755 });
  const env = (PATH) => stepEnvironment({ env: { PATH, GIT_EXEC_PATH: inner } }).GIT_EXEC_PATH;
  assert.equal(env(path.join(bundle, 'bin')), inner);
  assert.equal(env(process.env.PATH), undefined);
});
