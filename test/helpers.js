import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isWindows = process.platform === 'win32';
export const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim();
export const root = path.resolve(import.meta.dirname, '..');
export const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A throwaway Hearth home and workspace with stand-in CLIs. Call before importing any source file. */
export function sandbox() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-test-')));
  const home = path.join(base, 'home folder');
  const workspace = path.join(base, 'work space');
  const bin = path.join(base, 'bin');
  for (const dir of [home, workspace, bin]) fs.mkdirSync(dir, { recursive: true });
  for (const which of ['copilot', 'claude']) {
    const fake = path.join(root, 'test/fixtures/fake-cli.mjs');
    if (isWindows) fs.writeFileSync(path.join(bin, `${which}.cmd`), `@"${process.execPath}" "${fake}" ${which} %*\r\n`);
    else fs.writeFileSync(path.join(bin, which), `#!/bin/sh\nexec "${process.execPath}" "${fake}" ${which} "$@"\n`, { mode: 0o755 });
  }
  Object.assign(process.env, { HEARTH_HOME: home, HEARTH_TEST_SECRETS: '1', COPILOT_HOME: path.join(base, 'copilot'), PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ workspace, onboarded: true, approvedRecipients: ['me@example.com'], env: { PATH: process.env.PATH, COPILOT_HOME: process.env.COPILOT_HOME } }));
  return { base, home, workspace, bin, cleanup: () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }) };
}

export async function until(check, message, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await wait(60);
  }
  return assert.fail(`Timed out: ${message}`);
}

export function hearth(...args) {
  const child = spawn(process.execPath, [path.join(root, 'bin/hearth.js'), ...args], { env: process.env });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  return { child, done: new Promise((resolve) => { child.on('close', (code) => resolve({ code, output })); }) };
}
