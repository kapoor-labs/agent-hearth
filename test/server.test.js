import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { git, sandbox, until } from './helpers.js';

const box = sandbox();
const { createServer } = await import('../src/server/index.js');
const { accessKey } = await import('../src/core/settings.js');
const { closeDb, createRun, update } = await import('../src/core/db.js');

const server = createServer();
let port;
let cookie;

/** Uses node:http because fetch won't let a test send a false Host or Origin. */
function send(method, url, { body, headers = {}, signedIn = true } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...(signedIn && { cookie }), ...(method !== 'GET' && { 'x-hearth': '1' }), ...headers } }, (response) => {
      let text = '';
      response.setEncoding('utf8').on('data', (chunk) => { text += chunk; }).on('end', () => {
        let json;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: response.statusCode, headers: response.headers, text, json });
      });
    });
    request.on('error', reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const get = async (url) => { const reply = await send('GET', `/api${url}`); assert.equal(reply.status, 200, reply.text); return reply.json; };
const post = async (url, body = {}) => { const reply = await send('POST', `/api${url}`, { body }); assert.equal(reply.status, 200, reply.text); return reply.json; };
const finished = (id) => until(async () => { const run = await get(`/runs/${id}`); return run.finished_at && run; }, `run ${id} to finish`);

before(async () => {
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  port = server.address().port;
  const reply = await send('GET', `/?key=${accessKey()}`, { signedIn: false });
  assert.equal(reply.status, 302);
  assert.match(reply.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  cookie = reply.headers['set-cookie'][0].split(';')[0];
  await post('/agents', { name: 'Helper', description: 'Helps', instructions: 'Be brief.', permissions: ['read'] });
});
after(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); closeDb(); box.cleanup(); });

test('lets in only the browser that has the key', async () => {
  assert.equal((await send('GET', '/api/runs', { signedIn: false })).status, 401);
  assert.equal((await send('GET', '/?key=wrong', { signedIn: false })).status, 403);
  assert.equal((await send('GET', '/api/runs', { headers: { cookie: `hearth_${port}=wrong` }, signedIn: false })).status, 401);
  assert.match((await send('GET', '/runs')).text, /js\/app\.js/);
  assert.doesNotMatch((await send('GET', '/runs', { signedIn: false })).text, /js\/app\.js/);
});

test('refuses requests that another website could cause', async () => {
  const body = { name: 'Sneaky', instructions: 'x' };
  assert.equal((await send('GET', '/api/runs', { headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await send('POST', '/api/agents', { body, headers: { 'x-hearth': '' } })).status, 403);
  assert.equal((await send('POST', '/api/agents', { body, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await get('/agents')).length, 1);
});

test('answers at the web address you set, and only there', async () => {
  const web = (method, url, headers = {}) => send(method, url, { ...(method !== 'GET' && { body: {} }), headers: { host: 'hearth.example.com', ...headers } });
  const save = (webAddress) => send('PUT', '/api/settings', { body: { webAddress } });
  assert.equal((await web('GET', '/')).status, 403);
  for (const bad of ['http://hearth.example.com', 'https://hearth.example.com/path', 'hearth', '10.0.0.4', 'hearth.example.com:4177', '*.example.com']) assert.ok((await save(bad)).json.fields?.webAddress, bad);
  assert.equal((await save(' https://Hearth.example.com/ ')).json.webAddress, 'hearth.example.com');

  assert.equal((await send('GET', '/api/runs', { signedIn: false, headers: { host: 'hearth.example.com' } })).status, 401);
  assert.match((await web('GET', `/?key=${accessKey()}`)).headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await web('GET', '/api/runs')).status, 200);
  assert.equal((await web('POST', '/api/schedule-health/repair', { origin: 'https://hearth.example.com' })).status, 200);
  for (const origin of ['http://hearth.example.com', 'https://evil.example', `http://127.0.0.1:${port}`]) assert.equal((await web('POST', '/api/schedule-health/repair', { origin })).status, 403, origin);
  assert.equal((await send('GET', '/api/runs', { headers: { host: 'other.example.com' } })).status, 403);

  assert.equal((await save('')).json.webAddress, '');
  assert.equal((await web('GET', '/')).status, 403);
});

test('serves nothing outside the screens folder', async () => {
  for (const url of ['/../package.json', '/%2e%2e/package.json', '/..%2f..%2fpackage.json', '/js/../../package.json']) {
    assert.doesNotMatch((await send('GET', url)).text, /"agent-hearth"/, url);
  }
});

test('never sends a saved secret back', async () => {
  await post('/connections', { name: 'Weather', type: 'apikey', variable: 'WEATHER_KEY', value: 'sesame-1234' });
  await post('/connections', { name: 'Tools', type: 'mcp', transport: 'http', url: 'https://tools.example/mcp', headers: [{ name: 'Authorization', value: 'sesame-1234' }] });
  for (const url of ['/connections', '/bootstrap', '/settings']) {
    const { text } = await send('GET', `/api${url}`);
    assert.doesNotMatch(text, /sesame-1234/, url);
    assert.ok(!text.includes(accessKey()), url);
  }
});

test('reports every problem with a new connection at once', async () => {
  const reply = await send('POST', '/api/connections', { body: { type: 'mcp', transport: 'http', url: 'http://tools.example' } });
  assert.equal(reply.status, 400);
  assert.deepEqual(Object.keys(reply.json.fields).sort(), ['name', 'url']);
});

test('explains a connection that can’t be reached', async () => {
  await post('/connections', { name: 'Nowhere', type: 'mcp', transport: 'http', url: 'http://127.0.0.1:9/mcp' });
  const { ok, message } = await post('/connections/nowhere/test');
  assert.equal(ok, false);
  assert.doesNotMatch(message, /ECONN|fetch failed/);
});

test('saves an unfinished automation, but does not schedule or run it', async () => {
  const saved = await post('/automations', { name: 'Half done', steps: [{ type: 'agent', ref: '', prompt: '' }], schedule: { type: 'daily', time: '09:00' }, scheduleOn: true });
  assert.equal(saved.scheduleOn, false);
  assert.ok(saved.pausedBecauseIncomplete);
  const reply = await send('POST', '/api/automations/half-done/schedule', { body: { on: true } });
  assert.equal(reply.status, 400);
  assert.ok(reply.json.fields['steps.0.ref']);
});

test('runs, cancels and reruns, and keeps used items from being deleted', async () => {
  await post('/automations', { name: 'Slow', steps: [{ type: 'agent', ref: 'helper', prompt: 'do:hang' }], schedule: { type: 'manual' } });
  assert.equal((await send('DELETE', '/api/agents/helper')).status, 400);
  const { runId } = await post('/automations/slow/run');
  await until(async () => (await get(`/runs/${runId}`)).status === 'running', 'the run to start');
  assert.equal((await send('DELETE', '/api/automations/slow')).status, 400);
  await post(`/runs/${runId}/cancel`);
  assert.equal((await finished(runId)).status, 'cancelled');
  const again = await post(`/runs/${runId}/again`);
  assert.notEqual(again.runId, runId);
  await post(`/runs/${again.runId}/cancel`);
  await finished(again.runId);
  assert.equal((await get('/runs?automation=slow&status=cancelled')).total, 2);
});

test('a run that needs a review stays on Today until it is handled', async () => {
  await post('/scripts', { name: 'Check', runtime: 'node', code: "import fs from 'node:fs'; fs.writeFileSync(process.env.HEARTH_OUTCOME_FILE, JSON.stringify({ outcome: 'review', summary: 'Two drafts.' }));" });
  await post('/automations', { name: 'Drafts', steps: [{ type: 'script', ref: 'check' }], schedule: { type: 'manual' } });
  const waiting = async () => JSON.stringify((await get('/today')).attention).includes(runId);
  const { runId } = await post('/automations/drafts/run');
  assert.equal((await finished(runId)).outcome, 'review');
  assert.equal(await waiting(), true);
  await post(`/runs/${runId}/handled`);
  assert.equal(await waiting(), false);
  await post(`/runs/${runId}/handled`, { handled: false });
  assert.equal(await waiting(), true);
});

test('a skipped run does not hide an earlier failure', async () => {
  await post('/scripts', { name: 'Fail', runtime: 'node', code: 'process.exit(1);' });
  await post('/automations', { name: 'Fails', steps: [{ type: 'script', ref: 'fail' }], schedule: { type: 'manual' } });
  const failed = await finished((await post('/automations/fails/run')).runId);
  assert.equal(failed.status, 'failed');
  const attention = async () => (await get('/today')).attention.filter((item) => item.type === 'failed');
  const shown = await attention();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].runId, failed.id);
  createRun({ definition: { name: 'Fails', steps: [] }, automationId: 'fails', trigger: 'schedule', status: 'skipped' });
  assert.equal((await attention()).length, 1);
  await post(`/runs/${failed.id}/handled`);
  assert.equal((await attention()).length, 0);
  await post(`/runs/${failed.id}/handled`, { handled: false });
  assert.equal((await attention()).length, 1);
  createRun({ definition: { name: 'Fails', steps: [] }, automationId: 'fails', trigger: 'schedule', status: 'succeeded' });
  assert.equal((await attention()).length, 0);
});

test('search looks inside results', async () => {
  await post('/scripts', { name: 'Heron', runtime: 'node', code: "import fs from 'node:fs'; fs.writeFileSync(process.env.HEARTH_OUTPUT_DIR + '/result.md', 'The heron landed. 100% sure.'); fs.writeFileSync(process.env.HEARTH_OUTCOME_FILE, JSON.stringify({ outcome: 'results', summary: 'Done.' }));" });
  await post('/automations', { name: 'Birds', steps: [{ type: 'script', ref: 'heron' }], schedule: { type: 'manual' } });
  const run = await finished((await post('/automations/birds/run')).runId);
  assert.equal(run.status, 'succeeded', run.error);
  const heron = await get('/runs?q=HERON');
  assert.equal(heron.total, 1);
  assert.match(heron.runs[0].found, /heron landed/);
  assert.equal((await get('/runs?q=100%25')).total, 1);
  assert.equal((await get('/runs?q=1%25sure')).total, 0);
  const byName = await get('/runs?q=Birds');
  assert.equal(byName.total, 1);
  assert.ok(!('found' in byName.runs[0]));
  for (const listed of [heron, byName]) for (const row of listed.runs) assert.ok(!('result' in row), 'lists must not carry the result text');
});

test('continues a failed run from the step that failed', async () => {
  await post('/scripts', { name: 'Prints', runtime: 'node', code: "console.log('Counted 12 things');" });
  await post('/automations', { name: 'Resume', steps: [{ type: 'script', ref: 'prints' }, { type: 'agent', ref: 'helper', prompt: 'do:fail' }], schedule: { type: 'manual' } });
  const failed = await finished((await post('/automations/resume/run')).runId);
  assert.equal(failed.status, 'failed');
  assert.equal((await get(`/runs/${failed.id}`)).continueFrom.position, 1);
  const definition = await get('/automations/resume');
  definition.steps[1].prompt = 'Hello';
  assert.equal((await send('PUT', '/api/automations/resume', { body: definition })).status, 200);
  const { runId } = await post(`/runs/${failed.id}/continue`);
  const run = await finished(runId);
  assert.equal(run.status, 'succeeded', run.error);
  assert.equal(run.continued, failed.id);
  assert.equal((await send('POST', `/api/runs/${runId}/continue`)).status, 400);
});

test('opens only files that belong to the run', async () => {
  const { runId } = await post('/try', { kind: 'agents', item: { name: 'Helper', instructions: 'Be brief.', permissions: [] }, prompt: 'Hello', harness: 'copilot' });
  assert.equal((await finished(runId)).status, 'succeeded');
  assert.equal((await send('GET', `/api/runs/${runId}/log/0`)).status, 200);
  for (const name of ['../../../../settings.json', '..%2F..%2F..%2F..%2Fsettings.json', encodeURIComponent(path.join(box.home, 'settings.json'))]) {
    const reply = await send('GET', `/api/runs/${runId}/files/0?name=${name}`);
    assert.ok(reply.status >= 400, name);
    assert.doesNotMatch(reply.text, /approvedRecipients/);
  }
});

test('gives a finished run’s whole result, however long', async () => {
  await post('/scripts', { name: 'Long', runtime: 'node', code: "import fs from 'node:fs'; import path from 'node:path'; fs.writeFileSync(path.join(process.env.HEARTH_OUTPUT_DIR, 'result.md'), '# Start\\n\\n' + 'é line\\n'.repeat(80_000) + '**End**');" });
  await post('/automations', { name: 'Long result', steps: [{ type: 'script', ref: 'long' }], schedule: { type: 'manual' } });
  const run = await finished((await post('/automations/long-result/run')).runId);
  assert.equal(run.status, 'succeeded', run.error);
  assert.ok(run.result === `# Start\n\n${'é line\n'.repeat(80_000)}**End**\n`);
});

test('imports agents and skills from another project', async () => {
  const project = path.join(box.base, 'old');
  fs.mkdirSync(path.join(project, '.claude/skills/tidy'), { recursive: true });
  fs.mkdirSync(path.join(project, '.github/agents'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude/skills/tidy/SKILL.md'), '---\nname: tidy\ndescription: Tidies\n---\nTidy up.');
  fs.writeFileSync(path.join(project, '.github/agents/reviewer.agent.md'), '---\nname: reviewer\ndescription: Reviews\n---\nReview it.');
  fs.writeFileSync(path.join(project, 'hidden-notes.md'), 'secret');
  const found = (await post('/import/scan', { folder: project })).filter((item) => item.path.startsWith(project));
  assert.deepEqual(found.map((item) => item.name).sort(), ['reviewer', 'tidy']);
  await post('/import', { folder: project, paths: [...found.map((item) => item.path), path.join(project, 'hidden-notes.md')] });
  assert.match((await get('/skills/tidy')).instructions, /Tidy up/);
  assert.match((await get('/agents/reviewer')).instructions, /Review it/);
  assert.ok(!JSON.stringify(await get('/agents')).includes('hidden-notes'));
});

test('the folder report example reports changes once', async () => {
  const watched = path.join(box.base, 'watched folder');
  fs.mkdirSync(watched);
  fs.writeFileSync(path.join(watched, 'one.txt'), '1');
  const item = await post('/templates/folder-report');
  const definition = await get(`/automations/${item.id}`);
  definition.steps[0].inputs.folder = watched;
  assert.equal((await send('PUT', `/api/automations/${item.id}`, { body: definition })).status, 200);
  const run = async () => finished((await post(`/automations/${item.id}/run`)).runId);
  await run();
  fs.writeFileSync(path.join(watched, 'two.txt'), '2');
  const changed = await run();
  assert.equal(changed.outcome, 'results', changed.error);
  assert.match(JSON.stringify(changed), /two\.txt/);
  assert.equal((await run()).outcome, 'nothing');
});

test('the news digest example uses the agent only when there is news', async () => {
  const feed = http.createServer((request, response) => response.end('<?xml version="1.0"?><rss version="2.0"><channel><title>News</title><item><title>Tea &amp; cake</title><link>https://news.example/1</link><guid>1</guid></item></channel></rss>'));
  await new Promise((resolve) => { feed.listen(0, '127.0.0.1', resolve); });
  try {
    const item = await post('/templates/news-digest');
    const definition = await get(`/automations/${item.id}`);
    definition.steps[0].inputs.feeds = `http://127.0.0.1:${feed.address().port}/`;
    assert.equal((await send('PUT', `/api/automations/${item.id}`, { body: definition })).status, 200);
    const first = await finished((await post(`/automations/${item.id}/run`)).runId);
    assert.deepEqual(first.steps.map((step) => step.status), ['succeeded', 'succeeded', 'succeeded'], first.error);
    const second = await finished((await post(`/automations/${item.id}/run`)).runId);
    assert.equal(second.outcome, 'nothing');
    assert.deepEqual(second.steps.map((step) => step.status), ['succeeded', 'not_run', 'not_run']);
  } finally { feed.close(); }
});

test('the continuous improvement example waits for a project, then shows each round and what it changed', async () => {
  const made = await get(`/automations/${(await post('/templates/continuous-improvement')).id}`);
  assert.equal(made.steps[1].type, 'repeat');
  assert.equal(made.steps[1].max, 15);
  assert.deepEqual(made.steps[1].steps.map((step) => [step.refName, step.role]), [['Developer', undefined], ['Tester', 'test'], ['Lead', undefined]]);
  assert.deepEqual(Object.keys(made.problems), ['folder']);

  const folder = path.join(box.base, 'tidepool');
  fs.mkdirSync(folder);
  git(folder, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(folder, 'readme.md'), 'Hello\n');
  git(folder, 'add', '.');
  git(folder, 'commit', '-q', '-m', 'Start');
  const [, repeat] = made.steps;
  repeat.steps[0].prompt = 'Build it. edit:yes';
  repeat.steps[1].prompt = 'Test it. edit:yes test:passed';
  repeat.steps[2].prompt = 'Check it. verdict:changes,approved';
  const saved = await send('PUT', `/api/automations/${made.id}`, { body: { ...made, folder } });
  assert.deepEqual(saved.json.problems, {});

  const { runId } = await post(`/automations/${made.id}/run`);
  const listed = await until(async () => { const { active } = await get(`/automations/${made.id}`); return active?.step?.round && active; }, 'a round to start');
  assert.equal(listed.step.rounds, 15);
  assert.equal(listed.stepCount, 3);
  const run = await finished(runId);
  assert.equal(run.outcome, 'results', run.error);
  assert.deepEqual(run.steps.filter((step) => step.reviews).map((step) => step.round), [1, 2]);
  assert.equal(run.copy.hasDiff, true);
  const [all, second] = [await get(`/runs/${runId}/changes`), await get(`/runs/${runId}/changes?round=2`)];
  assert.match(all.text, /^diff --git/);
  assert.notEqual(all.text, second.text);
  assert.equal((await send('GET', `/api/runs/${runId}/changes?round=9`)).status, 404);
  assert.notEqual((await get(`/runs/${runId}/changes?round=2&part=tests`)).text, second.text);
});

test('the build features example asks what to build and where', async () => {
  const made = await get(`/automations/${(await post('/templates/build-features')).id}`);
  assert.deepEqual(made.problems, {});
  const other = await get(`/automations/${(await post('/templates/continuous-improvement')).id}`);
  assert.equal(made.steps[1].steps[0].ref, other.steps[1].steps[0].ref);
  made.steps[1].steps.forEach((step, at) => { step.prompt = ['Build it. edit:yes', 'Test it. test:passed', 'Check it. verdict:approved'][at]; });
  await send('PUT', `/api/automations/${made.id}`, { body: made });

  const refused = await send('POST', `/api/automations/${made.id}/run`, { body: { folder: 'nowhere' } });
  assert.equal(refused.status, 400);
  assert.deepEqual(Object.keys(refused.json.fields).sort(), ['folder', 'requirements']);
  assert.equal((await send('PUT', `/api/automations/${made.id}`, { body: { ...made, schedule: { type: 'daily', time: '08:00' }, scheduleOn: true } })).json.scheduleOn, false);
  await send('PUT', `/api/automations/${made.id}`, { body: made });

  const folder = path.join(box.base, 'tidepool');
  const { runId } = await post(`/automations/${made.id}/run`, { folder, requirements: 'A dark theme' });
  const run = await finished(runId);
  assert.equal(run.outcome, 'results', run.error);
  assert.deepEqual([run.given.requirements, run.steps.filter((step) => step.tests).length], ['A dark theme', 1]);
  assert.equal((await get(`/automations/${made.id}/start`)).recent[0].folder, folder);
  const again = await finished((await post(`/runs/${runId}/again`)).runId);
  assert.equal(again.given.requirements, 'A dark theme');
});

test('browses folders, marks Git projects and makes new ones', async () => {
  const root = path.join(box.base, 'browse');
  for (const folder of ['app 10/.git', 'app 2', '.hidden']) fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
  const at = (folder, more = '') => `/folders?path=${encodeURIComponent(folder)}${more}`;

  const found = await get(at(root));
  assert.deepEqual(found.folders.map(({ name, git: isGit }) => [name, isGit]), [['app 2', false], ['app 10', true]]);
  assert.equal(found.parent, path.dirname(root));
  assert.equal((await get('/folders')).path, found.places[0].path);

  const gone = path.join(root, 'gone', 'deeper');
  assert.equal((await get(at(gone, '&nearest=1'))).path, root);
  for (const bad of [gone, path.join(root, 'notes.txt'), 'some/folder']) {
    const reply = await send('GET', `/api${at(bad)}`);
    assert.equal(reply.status, 400);
    assert.ok(reply.json.fields.path);
  }

  assert.equal((await post('/folders', { parent: root, name: ' New one ' })).path, path.join(root, 'New one'));
  for (const name of ['', '..', '../out', 'a\\b', 'New one']) assert.ok((await send('POST', '/api/folders', { body: { parent: root, name } })).json.fields.name, name);
  assert.equal((await send('GET', '/api/folders', { signedIn: false })).status, 401);
});
