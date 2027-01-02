import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import tls from 'node:tls';
import { after, test } from 'node:test';
import { sandbox } from './helpers.js';

const box = sandbox();
const { calendarSlots, describeSchedule, nextRuns, scheduleProblem } = await import('../src/core/schedule.js');
const { plist } = await import('../src/scheduler/launchd.js');
const { quoteArgument, taskXml } = await import('../src/scheduler/windows.js');
const { harnesses } = await import('../src/harness/index.js');
const { saveItem, readItem, automationProblems, normalizeAutomation, isId } = await import('../src/core/definitions.js');
const { renderMarkdown } = await import('../src/core/markdown.js');
const { sendMail, checkSmtp, buildMessage } = await import('../src/connections/smtp.js');
const { deliver, importMail, saveConnection, loadConnections } = await import('../src/connections/index.js');
const { loadSettings, modelFor, saveSettings } = await import('../src/core/settings.js');
const { closeDb } = await import('../src/core/db.js');
const { copyText } = await import('../ui/js/clipboard.js');
after(() => { closeDb(); box.cleanup(); });

const local = (date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${date.getHours()}:${date.getMinutes()}`;

test('works out the next runs', () => {
  const from = new Date(2026, 0, 30, 9, 0);
  const next = (schedule, count = 2) => nextRuns(schedule, count, from).map(local);
  assert.deepEqual(next({ type: 'daily', time: '08:00' }), ['2026-1-31 8:0', '2026-2-1 8:0']);
  assert.deepEqual(next({ type: 'weekly', days: [5], time: '09:00' }), ['2026-2-6 9:0', '2026-2-13 9:0']);
  assert.deepEqual(next({ type: 'monthly', day: 31, time: '07:30' }), ['2026-1-31 7:30', '2026-3-31 7:30']);
  assert.deepEqual(next({ type: 'interval', minutes: 240 }), ['2026-1-30 12:0', '2026-1-30 16:0']);
  assert.deepEqual(next({ type: 'manual' }), []);
  assert.equal(describeSchedule({ type: 'weekly', days: [1, 2, 3, 4, 5], time: '08:00' }).replace(/ at 0?8:00.*/, ' at 8'), 'Weekdays at 8');
  assert.equal(calendarSlots({ type: 'interval', minutes: 20 }).length, 3);
  assert.ok(scheduleProblem({ type: 'daily', time: '25:00' }));
  assert.ok(scheduleProblem({ type: 'weekly', days: [], time: '08:00' }));
});

test('writes a schedule macOS accepts', { skip: process.platform !== 'darwin' }, () => {
  const file = path.join(box.base, 'test.plist');
  fs.writeFileSync(file, plist({ id: 'a', schedule: { type: 'weekly', days: [0, 3], time: '08:05' }, command: ['/a b/node', 'x&<y>'], env: { HEARTH_HOME: '/h & h' } }));
  const result = spawnSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' });
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.ProgramArguments, ['/a b/node', 'x&<y>']);
  assert.deepEqual(data.StartCalendarInterval, [{ Weekday: 0, Hour: 8, Minute: 5 }, { Weekday: 3, Hour: 8, Minute: 5 }]);
  assert.equal(data.EnvironmentVariables.HEARTH_HOME, '/h & h');
});

test('quotes Windows arguments and describes the task', () => {
  assert.equal(quoteArgument('plain'), 'plain');
  assert.equal(quoteArgument('C:\\Program Files\\'), '"C:\\Program Files\\\\"');
  assert.equal(quoteArgument('say "hi"'), '"say \\"hi\\""');
  const entry = { schedule: { type: 'weekly', days: [3, 1], time: '08:00' }, command: ['C:\\Program Files\\nodejs\\node.exe', 'C:\\a & b\\hearth.js', 'run', 'x'], env: { HEARTH_HOME: 'C:\\my home' } };
  const { xml, mark } = taskXml(entry);
  assert.match(xml, /<DaysOfWeek><Monday \/><Wednesday \/><\/DaysOfWeek>/);
  assert.match(xml, /--headless &quot;C:\\Program Files\\nodejs\\node\.exe&quot; &quot;C:\\a &amp; b\\hearth\.js&quot; run x --home &quot;C:\\my home&quot;/);
  assert.ok(xml.includes(mark));
  assert.notEqual(taskXml({ ...entry, schedule: { type: 'daily', time: '08:00' } }).mark, mark);
  for (const schedule of [{ type: 'interval', minutes: 30 }, { type: 'hourly', minute: 5 }, { type: 'monthly', day: 31, time: '09:00' }]) assert.match(taskXml({ ...entry, schedule }).xml, /<CalendarTrigger>/);
});

const replay = (id, name, code = 0) => {
  const parser = harnesses[id].createParser({ usageFile: path.join(import.meta.dirname, 'fixtures/copilot-usage.json') });
  const events = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', `${name}.jsonl`), 'utf8').split('\n').flatMap((line) => parser.line(line));
  return { events, ...parser.finish({ code, stderr: '' }) };
};

test('reads a recorded Copilot run', () => {
  const denied = replay('copilot', 'copilot-denied');
  assert.equal(denied.error, '');
  assert.deepEqual(denied.denied, ['Ran a command']);
  assert.equal(denied.usage.model, 'claude-haiku-4.5');
  assert.ok(denied.usage.credits > 1 && denied.usage.inputTokens > 1000);
  const tools = replay('copilot', 'copilot-tools');
  assert.ok(tools.events.some((event) => event.type === 'tool' && event.title === 'Used hearth_test: secret_number'));
  assert.ok(tools.events.some((event) => event.type === 'tool_result' && event.text === '4417'));
  assert.match(tools.final, /4417/);
  assert.match(harnesses.copilot.createParser().finish({ code: 0, stderr: '' }).error, /before it finished/);
});

test('reads a Claude run and its errors', () => {
  const run = replay('claude', 'claude-denied');
  assert.deepEqual(run.denied, ['Ran a command']);
  assert.equal(run.final, 'The note says hello.');
  assert.equal(run.usage.dollars, 0.0123);
  assert.ok(run.events.some((event) => event.title === 'Tool server broken'));
  assert.equal(run.events.filter((event) => event.type === 'denied').length, 1);
  const parser = harnesses.claude.createParser();
  parser.line(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }));
  assert.match(parser.finish({ code: 0, stderr: '' }).error, /isn't signed in/);
});

test('keeps what an agent reported when Hearth blocks a command', () => {
  const read = (parser, ...lines) => ({ events: lines.flatMap((line) => parser.line(JSON.stringify(line))), denied: parser.finish({ code: 0, stderr: '' }).denied });
  const refused = (rule) => ({ type: 'tool.execution_complete', data: { toolCallId: '1', success: false, error: { code: 'denied', message: `Permission to run this tool was denied due to the following rules: \`shell(${rule})\`` } } });
  const call = (command) => [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'Bash', input: { command } }] } }, { type: 'system', subtype: 'permission_denied', tool_name: 'Bash', tool_use_id: '1', message: 'Denied' }];
  const { copilot, claude } = harnesses;
  for (const run of [read(copilot.createParser(), refused('gh pr create:*')), read(claude.createParser({ guarded: true }), ...call('git status; gh pr create --fill'))]) {
    assert.deepEqual(run.denied, []);
    assert.equal(run.events.at(-1).type, 'blocked');
    assert.match(run.events.at(-1).title, /gh pr create/);
  }
  for (const run of [read(copilot.createParser(), refused('rm:*')), read(claude.createParser({ guarded: true }), ...call('gh pr list')), read(claude.createParser(), ...call('git push'))]) assert.equal(run.denied.length, 1);
});

test('gives each step only what its agent was allowed', async () => {
  fs.mkdirSync(process.env.COPILOT_HOME, { recursive: true });
  fs.writeFileSync(path.join(process.env.COPILOT_HOME, 'mcp-config.json'), JSON.stringify({ mcpServers: { github: {}, stray: {} } }));
  const input = (stepDir) => ({
    agent: { name: 'A', description: '', instructions: 'Hi', permissions: ['read', 'write'] }, skills: [],
    connections: { mcpServers: { notes: { type: 'http', url: 'https://x.test', headers: { Authorization: 'secret-token' } } }, copilotServers: ['github'] },
    model: '', stepDir, cwd: '/work', readable: ['/in'], writable: ['/out'], limits: { credits: 5, dollars: 2 },
  });
  const copilotArgs = harnesses.copilot.prepare(input(path.join(box.base, 's1'))).args;
  const value = (args, name) => args.flatMap((arg, index) => (arg === name ? [args[index + 1]] : []));
  assert.deepEqual(value(copilotArgs, '--allow-tool'), ['read', 'write(/work/**)', 'write(/out/**)', 'notes', 'github']);
  assert.deepEqual(value(copilotArgs, '--disable-mcp-server'), ['stray']);
  assert.ok(!copilotArgs.join(' ').includes('secret-token'));
  const claudeArgs = harnesses.claude.prepare(input(path.join(box.base, 's2'))).args;
  assert.ok(claudeArgs.includes('Edit(//work/**)') && claudeArgs.includes('mcp__notes__*'));
  assert.ok(claudeArgs.includes('--strict-mcp-config') && !claudeArgs.includes('Bash'));
  assert.equal(value(claudeArgs, '--max-budget-usd')[0], '2');
});

test('allows edits under both names of a linked folder', () => {
  const real = fs.mkdtempSync(path.join(fs.realpathSync.native(box.base), 'real-'));
  const link = path.join(box.base, 'link');
  fs.symlinkSync(real, link, 'junction');
  const input = { agent: { name: 'A', description: '', instructions: 'Hi', permissions: ['write'] }, skills: [], connections: { mcpServers: {}, copilotServers: [] }, model: '', stepDir: path.join(box.base, 's3'), cwd: link, readable: [], writable: [], limits: {} };
  for (const [name, rule] of [['copilot', 'write('], ['claude', 'Edit(']]) {
    const rules = harnesses[name].prepare(input).args.filter((arg) => arg.startsWith(rule));
    assert.equal(rules.length, 2, name);
    assert.ok(rules.some((entry) => entry.includes(path.basename(real))) && rules.some((entry) => entry.includes('/link/')), name);
  }
});

test('keeps what was typed in agent, skill and script files', () => {
  const agent = { name: 'Größe: "A" #1', description: 'Says: yes\nand no', instructions: '---\nnot frontmatter\n---\nHello', permissions: [], skills: ['one', 'two'], connections: [], models: { copilot: 'auto', claude: '' } };
  assert.deepEqual(saveItem('agents', 'round', agent), { ...agent, id: 'round' });
  const code = 'print("hi")\n# ünï\n';
  assert.equal(saveItem('scripts', 'py', { name: 'Py', runtime: 'python', code }).code, code);
  assert.throws(() => saveItem('agents', 'round', agent, { create: true }), /taken/);
  for (const id of ['../x', 'a/b', 'con', 'A', '']) assert.equal(isId(id), false);
  fs.writeFileSync(path.join(box.workspace, 'scripts/py/script.json'), '{oops');
  assert.match(readItem('scripts', 'py').broken, /can't be read/);
});

test('says what is missing from an automation', () => {
  const problems = automationProblems(normalizeAutomation({
    name: '', steps: [{ type: 'agent', ref: 'gone', prompt: '' }], schedule: { type: 'daily' }, notify: { connection: 'x', to: 'stranger@example.com' },
  }));
  assert.deepEqual(Object.keys(problems).sort(), ['name', 'notify.connection', 'notify.to', 'schedule', 'steps.0.prompt', 'steps.0.ref']);
});

test('never lets an agent put live HTML in a result', () => {
  const html = renderMarkdown('# Hi <script>x</script>\n\n[a](javascript:alert(1)) [ok](https://a.test/?q="x") ![p](https://t.test/p.png)\n\n| a | b |\n|---|---|\n| 1 | <img src=x onerror=y> |');
  assert.doesNotMatch(html, /<script|<img|href="javascript/i);
  assert.match(html, /<table/);
  assert.match(html, /href="https:\/\/a\.test/);
});

async function mailServer(t, { offerTls = true, accept = true } = {}) {
  const key = path.join(box.base, 'key.pem');
  const cert = path.join(box.base, 'cert.pem');
  if (!fs.existsSync(cert)) {
    const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost']);
    if (made.status !== 0) return t.skip('openssl is not available');
  }
  const seen = [];
  const talk = (socket, secure) => {
    let mail = false;
    let buffer = '';
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      buffer += chunk;
      while (buffer.includes('\r\n')) {
        const line = buffer.slice(0, buffer.indexOf('\r\n'));
        buffer = buffer.slice(line.length + 2);
        seen.push(line);
        if (mail) { if (line === '.') { mail = false; socket.write('250 ok\r\n'); } continue; }
        if (line.startsWith('EHLO')) socket.write(offerTls && !secure ? '250-hi\r\n250 STARTTLS\r\n' : '250-hi\r\n250 AUTH PLAIN\r\n');
        else if (line === 'STARTTLS') { socket.write('220 go\r\n'); socket.removeAllListeners('data'); talk(new tls.TLSSocket(socket, { isServer: true, key: fs.readFileSync(key), cert: fs.readFileSync(cert) }), true); return; }
        else if (line.startsWith('AUTH')) socket.write(accept ? '235 ok\r\n' : '535 no\r\n');
        else if (line === 'DATA') { mail = true; socket.write('354 go\r\n'); }
        else if (line === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  };
  const server = net.createServer((socket) => { socket.write('220 test\r\n'); talk(socket, false); });
  await new Promise((resolve) => { server.listen(0, 'localhost', resolve); });
  t.after(() => server.close());
  return { seen, config: { host: 'localhost', port: server.address().port, user: 'me@example.com', password: 'pw' }, ca: fs.readFileSync(cert) };
}

test('sends mail only over an encrypted connection', async (t) => {
  const mail = await mailServer(t);
  if (!mail) return;
  await sendMail(mail.config, { to: 'me@example.com', subject: 'Zürich\r\nBcc: x@y.z', text: 'Hi\n.\nbye', html: '<p>Hi</p>' }, { ca: mail.ca });
  assert.ok(mail.seen.includes('RCPT TO:<me@example.com>'));
  assert.ok(!mail.seen.some((line) => line.startsWith('Bcc')));
  await assert.rejects(checkSmtp(mail.config), /certificate|self.signed/i);
});

test('does not send a password without encryption, and explains a refused one', async (t) => {
  const open = await mailServer(t, { offerTls: false });
  if (!open) return;
  await assert.rejects(checkSmtp(open.config), /does not offer encryption/);
  assert.ok(!open.seen.some((line) => line.startsWith('AUTH')));
  const refusing = await mailServer(t, { accept: false });
  await assert.rejects(checkSmtp(refusing.config, { ca: refusing.ca }), /app password/);
});

test('mails approved people only, and never stores a password in the connection file', async () => {
  await saveConnection({ name: 'Mail', type: 'smtp', host: 'smtp.example.com', port: 587, user: 'me@example.com', password: 'hunter2hunter2' });
  await assert.rejects(deliver('mail', { to: 'stranger@example.com' }), /approved recipients/);
  assert.ok(!fs.readFileSync(path.join(box.home, 'connections.json'), 'utf8').includes('hunter2'));
  await assert.rejects(saveConnection({ id: 'mail', name: 'Mail', host: 'evil.example.com', port: 587, user: 'me@example.com' }), (error) => Boolean(error.fields.password));
});

test('imports older mail settings', { skip: process.platform === 'darwin' && spawnSync('/usr/bin/security', ['find-generic-password', '-s', 'automation-agents-smtp']).status === 0 }, async () => {
  const file = path.join(box.base, 'old.env');
  fs.writeFileSync(file, 'SMTP_HOST=smtp.gmail.com\nSMTP_PORT=587\nSMTP_USER="old@example.com"\nSMTP_PASS=\'abcd efgh\'\nREPORT_TO=Boss@example.com\n');
  const { connection, recipient } = await importMail(file);
  assert.equal(connection.name, 'Gmail');
  assert.equal(recipient, 'boss@example.com');
  assert.ok(loadSettings().approvedRecipients.includes('boss@example.com'));
  assert.ok(loadConnections().some((entry) => entry.user === 'old@example.com'));
});

test('never sends Copilot the “auto” model, which fails with a custom agent', () => {
  const before = loadSettings().defaultModels;
  try {
    saveSettings({ defaultModels: { copilot: 'auto', claude: '' } });
    const fallback = loadSettings().defaultModels.copilot;
    assert.ok(fallback && fallback !== 'auto');
    assert.equal(modelFor('copilot', 'auto', ''), fallback);
    assert.equal(modelFor('copilot', 'auto', 'gpt-6-sol'), 'gpt-6-sol');
    saveSettings({ defaultModels: { copilot: 'claude-haiku-4.5', claude: '' } });
    assert.equal(modelFor('copilot', undefined, 'auto'), 'claude-haiku-4.5');
    assert.equal(modelFor('claude', '', undefined), '');
  } finally { saveSettings({ defaultModels: before }); }
});

test('copies text unchanged, and says when the browser refuses', async () => {
  const text = '\n# Title\n\n- [a](https://example.com)  \n<b>é</b>\n';
  let copied;
  assert.equal(await copyText(text, { writeText: async (value) => { copied = value; } }), true);
  assert.equal(copied, text);
  assert.equal(await copyText(text, { writeText: async () => { throw new Error('NotAllowedError'); } }), false);
  assert.equal(await copyText(text, null), false);
});

test('formats multipart email alternatives and preserves Unicode across round trips', () => {
  const subject = 'Zürich café — 日本語テスト';
  const text = 'Plain text body with UTF-8: café, naïve, €100, 日本語.';
  const html = '<p>HTML body with UTF-8: café, naïve, €100, 日本語.</p>';
  const raw = buildMessage({ from: 'hearth@example.com', to: 'user@example.com', subject, text, html });

  const [headerBlock, ...rest] = raw.split('\r\n\r\n');
  const body = rest.join('\r\n\r\n');

  const subjectMatch = /^Subject: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/m.exec(headerBlock);
  assert.ok(subjectMatch, 'Expected UTF-8 base64 encoded Subject header');
  assert.equal(Buffer.from(subjectMatch[1], 'base64').toString('utf8'), subject);

  const boundaryMatch = /^Content-Type: multipart\/alternative; boundary="([^"]+)"$/m.exec(headerBlock);
  assert.ok(boundaryMatch, 'Expected multipart/alternative boundary header');
  const boundary = boundaryMatch[1];

  const delim = `--${boundary}\r\n`;
  const close = `--${boundary}--`;
  assert.ok(body.startsWith(delim), 'Expected body to open with boundary delimiter');
  assert.ok(body.endsWith(close), 'Expected body to end with closing boundary delimiter');

  const inner = body.slice(delim.length, -close.length);
  const parts = inner.split(`\r\n${delim}`);
  assert.equal(parts.length, 2);

  const decodePart = (part) => {
    const splitAt = part.indexOf('\r\n\r\n');
    assert.notEqual(splitAt, -1);
    return {
      headers: part.slice(0, splitAt),
      decoded: Buffer.from(part.slice(splitAt + 4).replace(/\r\n/g, ''), 'base64').toString('utf8'),
    };
  };

  const plainPart = decodePart(parts[0]);
  assert.match(plainPart.headers, /Content-Type: text\/plain; charset=utf-8/);
  assert.match(plainPart.headers, /Content-Transfer-Encoding: base64/);
  assert.equal(plainPart.decoded, text);

  const htmlPart = decodePart(parts[1].replace(/\r\n$/, ''));
  assert.match(htmlPart.headers, /Content-Type: text\/html; charset=utf-8/);
  assert.match(htmlPart.headers, /Content-Transfer-Encoding: base64/);
  assert.equal(htmlPart.decoded, html);
});
