import fs from 'node:fs';
import path from 'node:path';
import { recordCheck, one } from '../core/db.js';
import { capture } from '../core/exec.js';
import { findExecutable, stepEnvironment } from '../core/environment.js';
import { ensureDir, homePath } from '../core/paths.js';
import { modelFor } from '../core/settings.js';
import { claude } from './claude.js';
import { copilot } from './copilot.js';
import { localModels } from './local.js';

export const harnesses = { copilot, claude };

let copilotModels;

/** Copilot CLI lists the models it knows in its help text. The account may not be able to use all of them. */
async function modelsFor(id, executable, version, env) {
  if (id !== 'copilot') return harnesses[id].models;
  if (copilotModels?.version !== version) {
    const help = await capture(executable, ['help', 'config'], { env });
    const section = /^\s*`model`:.*\n((?:\s+- ".+"\s*\n)+)/m.exec(help.stdout.replace(/\r/g, ''))?.[1] ?? '';
    copilotModels = { version, list: [...section.matchAll(/"([^"]+)"/g)].map((match) => match[1]) };
  }
  return copilotModels.list.length ? copilotModels.list : harnesses.copilot.models;
}

/** Fast check: is it installed, and what does it say about its own sign-in? Uses no allowance. */
export async function harnessStatus(id) {
  const { label, binary, install, models } = harnesses[id];
  const env = stepEnvironment();
  const executable = findExecutable(binary, env);
  const status = { id, label, models, install, installed: Boolean(executable), version: '', local: [], signedIn: null, lastTest: null };
  if (!executable) return status;
  const version = await capture(executable, ['--version'], { env });
  status.version = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0] ?? '';
  status.models = await modelsFor(id, executable, status.version, env);
  if (id === 'copilot') status.local = localModels(env).map(({ id: model, name, provider }) => ({ id: model, name, provider }));
  if (id === 'claude') {
    const auth = await capture(executable, ['auth', 'status'], { env });
    status.signedIn = auth.code === 0;
  }
  const check = one('SELECT * FROM checks WHERE id = ?', `harness:${id}`);
  if (check?.checked_at) status.lastTest = { ok: Boolean(check.ok), message: check.message, at: check.checked_at };
  return status;
}

/** Asks the CLI for a one-word answer, which proves sign-in and model both work. */
export async function testHarness(id) {
  const harness = harnesses[id];
  const env = stepEnvironment();
  const executable = findExecutable(harness.binary, env);
  let ok = false;
  let message = `${harness.label} isn't installed.`;
  if (executable) {
    const stepDir = fs.mkdtempSync(path.join(ensureDir(homePath('tmp')), 'test-'));
    const cwd = ensureDir(path.join(stepDir, 'work'));
    try {
      const plan = harness.prepare({
        agent: { name: 'Check', description: 'Connection check', instructions: 'Answer with one word.', permissions: [] }, skills: [],
        connections: { mcpServers: {}, copilotServers: [] }, model: modelFor(id), stepDir, cwd, readable: [], writable: [], limits: {},
      });
      const result = await capture(executable, plan.args, { input: 'Reply with the word ready.', env: { ...env, ...plan.env }, cwd, timeout: 90000 });
      const parser = harness.createParser(plan);
      for (const line of result.stdout.split('\n')) if (line) parser.line(line);
      const outcome = parser.finish({ code: result.code, stderr: result.stderr });
      ok = !outcome.error && Boolean(outcome.final);
      message = ok ? `Signed in and answering${outcome.usage.model ? ` with ${outcome.usage.model}` : ''}.` : result.timedOut ? 'It did not answer within 90 seconds.' : outcome.error || 'It gave no answer.';
    } finally {
      fs.rmSync(stepDir, { recursive: true, force: true });
    }
  }
  recordCheck(`harness:${id}`, ok, message);
  return { ok, message };
}
