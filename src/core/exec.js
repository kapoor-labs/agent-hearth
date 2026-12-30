import { spawn } from 'node:child_process';
import path from 'node:path';
import { isWindows } from './paths.js';

const META = /([()\][%!^"`<>&|;, *?])/g;

function quoteForCmd(argument) {
  const escaped = String(argument).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  // The arguments pass through cmd.exe twice: once here and once inside npm's .cmd file.
  return `"${escaped}"`.replace(META, '^$1').replace(META, '^$1');
}

/** Windows can't start npm's .cmd files directly, so they go through cmd.exe. */
export function commandFor(command, args) {
  if (!isWindows || !/\.(cmd|bat)$/i.test(command)) return { command, args, options: {} };
  const line = [path.normalize(command).replace(META, '^$1'), ...args.map(quoteForCmd)].join(' ');
  return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } };
}

/** Runs a short helper command and collects its output. Never throws for a non-zero exit. */
export function capture(command, args = [], { input, timeout = 15000, env, cwd } = {}) {
  return new Promise((resolve) => {
    const ready = commandFor(command, args);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const child = spawn(ready.command, ready.args, { env, cwd, windowsHide: true, ...ready.options });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeout);
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: error.message, timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr, timedOut }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
