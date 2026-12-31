// Stands in for the Copilot and Claude command-line tools. The prompt says how it should behave.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const [which, ...args] = process.argv.slice(2);
if (args.includes('--version')) { console.log(`${which} 9.9.9`); process.exit(0); }
if (args[0] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
const prompt = fs.readFileSync(0, 'utf8');
const systemFile = args.indexOf('--append-system-prompt-file');
const system = systemFile < 0 ? '' : fs.readFileSync(args[systemFile + 1], 'utf8');
const call = JSON.stringify({ which, args, prompt, system, env: process.env });
// A project copy is left alone, so only the edits a test asks for count as changes.
const inProject = fs.existsSync(path.join(process.cwd(), '.git')) && process.env.HEARTH_OUTPUT_DIR;
fs.writeFileSync(inProject ? path.join(process.env.HEARTH_OUTPUT_DIR, '../call.json') : path.join(process.cwd(), 'call.json'), call);
const round = Number(/This is round (\d+)/.exec(prompt)?.[1] ?? 1);
/** “name:a,b” means a in round 1 and b from round 2 on. */
const plan = (name) => { const list = new RegExp(`${name}:([\\w,-]+)`).exec(prompt)?.[1].split(','); return list?.[Math.min(round, list.length) - 1]; };
const usageFile = args[args.indexOf('--usage-output-file') + 1];
if (plan('credits')) fs.writeFileSync(usageFile, JSON.stringify({ totalNanoAiu: Number(plan('credits')) * 1e9 }));
if (plan('edit') === 'yes') fs.appendFileSync(path.join(process.cwd(), 'work.txt'), `Round ${round}\n`);
const say = (text) => (which === 'copilot'
  ? [{ type: 'session.start', data: { selectedModel: 'fake-model' } }, { type: 'assistant.message', data: { model: 'fake-model', content: text } }, { type: 'result', exitCode: 0, usage: { premiumRequests: 1 } }]
  : [{ type: 'system', subtype: 'init', model: 'fake-model', mcp_servers: [] }, { type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.5, usage: { input_tokens: 5, output_tokens: 6 } }]
).forEach((event) => console.log(JSON.stringify(event)));

const [verdict, tests] = [plan('verdict'), plan('test')];
const fixture = /fixture:([\w-]+)/.exec(prompt)?.[1];
if (fixture) process.stdout.write(fs.readFileSync(path.join(import.meta.dirname, `${fixture}.jsonl`)));
else if (prompt.includes('do:hang')) {
  // A grandchild in its own group, like the shell sessions the real tools start.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  fs.writeFileSync(path.join(process.cwd(), 'grandchild.pid'), String(child.pid));
  setInterval(() => {}, 1000);
} else if (verdict === 'none') say('Looks fine to me.');
else if (verdict) say(`# Review ${round}\n\nMissing the tests.\n\n\`\`\`outcome\n${JSON.stringify({ verdict: ['approved', 'uncounted', 'unchecked'].includes(verdict) ? 'approved' : 'changes needed', summary: `Review ${round}.`, checklist: verdict === 'uncounted' ? undefined : { passed: verdict === 'approved' ? 2 : 1, total: 2 } })}\n\`\`\``);
else if (tests === 'broken') { console.error('The tester broke'); process.exit(1); }
else if (tests) say(`# Test ${round}\n\nThe button does nothing.${tests === 'none' ? '' : `\n\n\`\`\`outcome\n${JSON.stringify({ test: tests, summary: `Test ${round}.`, checklist: { passed: tests === 'passed' ? 3 : 2, total: 3 } })}\n\`\`\``}`);
else if (plan('work') === 'fail') { console.error('It broke'); process.exit(1); }
else if (prompt.includes('do:fail')) { console.error('No supported model for this account'); process.exit(1); }
else if (prompt.includes('do:leak')) say(`The key is ${process.env.TEST_API_KEY} and ${Buffer.from(process.env.TEST_API_KEY).toString('base64')}`);
else if (prompt.includes('do:nothing')) say('Nothing new.\n\n```outcome\n{"outcome":"nothing","summary":"Nothing new today."}\n```');
else say('# Found it\n\nTwo things.\n\n```outcome\n{"outcome":"results","summary":"Found two things.","metrics":{"items":2}}\n```');
