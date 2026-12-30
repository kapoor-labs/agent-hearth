// Stands in for the Copilot and Claude command-line tools. The prompt says how it should behave.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const [which, ...args] = process.argv.slice(2);
if (args.includes('--version')) { console.log(`${which} 9.9.9`); process.exit(0); }
if (args[0] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
const prompt = fs.readFileSync(0, 'utf8');
fs.writeFileSync(path.join(process.cwd(), 'call.json'), JSON.stringify({ which, args, prompt, env: process.env }));
const say = (text) => (which === 'copilot'
  ? [{ type: 'session.start', data: { selectedModel: 'fake-model' } }, { type: 'assistant.message', data: { model: 'fake-model', content: text } }, { type: 'result', exitCode: 0, usage: { premiumRequests: 1 } }]
  : [{ type: 'system', subtype: 'init', model: 'fake-model', mcp_servers: [] }, { type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.5, usage: { input_tokens: 5, output_tokens: 6 } }]
).forEach((event) => console.log(JSON.stringify(event)));

const fixture = /fixture:([\w-]+)/.exec(prompt)?.[1];
if (fixture) process.stdout.write(fs.readFileSync(path.join(import.meta.dirname, `${fixture}.jsonl`)));
else if (prompt.includes('do:hang')) {
  // A grandchild in its own group, like the shell sessions the real tools start.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  fs.writeFileSync(path.join(process.cwd(), 'grandchild.pid'), String(child.pid));
  setInterval(() => {}, 1000);
} else if (prompt.includes('do:fail')) { console.error('No supported model for this account'); process.exit(1); }
else if (prompt.includes('do:leak')) say(`The key is ${process.env.TEST_API_KEY} and ${Buffer.from(process.env.TEST_API_KEY).toString('base64')}`);
else if (prompt.includes('do:nothing')) say('Nothing new.\n\n```outcome\n{"outcome":"nothing","summary":"Nothing new today."}\n```');
else say('# Found it\n\nTwo things.\n\n```outcome\n{"outcome":"results","summary":"Found two things.","metrics":{"items":2}}\n```');
