import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { commandFor } from '../core/exec.js';
import { findExecutable, stepEnvironment } from '../core/environment.js';
import { killTree } from '../runner/process.js';

const PROTOCOL = '2025-06-18';
const hello = { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'hearth', version: '1' } };

async function checkLocal({ command, args = [] }, secret, timeout) {
  const env = { ...stepEnvironment(), ...secret.env };
  const executable = findExecutable(command, env);
  if (!executable) throw new Error(`“${command}” isn’t installed, or isn’t on your PATH.`);
  const ready = commandFor(executable, args);
  const child = spawn(ready.command, ready.args, { env, detached: process.platform !== 'win32', windowsHide: true, ...ready.options });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-500); });
  child.stdin.on('error', () => {});
  const pending = new Map();
  let fail;
  const failure = new Promise((_, reject) => { fail = reject; });
  failure.catch(() => {});
  child.on('error', (error) => fail(new Error(error.message)));
  child.on('exit', (code) => fail(new Error(`The tool server stopped with code ${code}. ${stderr.trim()}`.trim())));
  const timer = setTimeout(() => fail(new Error('The tool server did not answer in time.')), timeout);
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const message = JSON.parse(line);
      const wait = pending.get(message.id);
      if (!wait) return;
      pending.delete(message.id);
      if (message.error) wait.reject(new Error(message.error.message));
      else wait.resolve(message.result);
    } catch { /* servers may print other text */ }
  });
  let next = 1;
  const write = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const request = (method, params) => Promise.race([failure, new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    write({ id, method, params });
  })]);
  try {
    await request('initialize', hello);
    write({ method: 'notifications/initialized' });
    return (await request('tools/list', {})).tools ?? [];
  } finally {
    clearTimeout(timer);
    await killTree(child, { graceMs: 1000 });
  }
}

async function checkRemote({ url }, secret, timeout) {
  let session;
  const post = async (message) => {
    const response = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(timeout),
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL,
        ...(session && { 'mcp-session-id': session }), ...secret.headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
    });
    session = response.headers.get('mcp-session-id') ?? session;
    if (response.status === 401 || response.status === 403) throw new Error('The tool server refused the sign-in. Check the token.');
    if (!response.ok) throw new Error(`The tool server answered with error ${response.status}.`);
    if (message.id === undefined) return null;
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      let text = '';
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        text += chunk;
        for (const block of text.replaceAll('\r\n', '\n').split('\n\n').slice(0, -1)) {
          const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
          const parsed = data && JSON.parse(data);
          if (parsed?.id === message.id) return parsed;
        }
      }
      throw new Error('The tool server closed before answering.');
    }
    return response.json();
  };
  const result = (reply) => { if (reply.error) throw new Error(reply.error.message); return reply.result; };
  result(await post({ id: 1, method: 'initialize', params: hello }));
  await post({ method: 'notifications/initialized' });
  return result(await post({ id: 2, method: 'tools/list', params: {} })).tools ?? [];
}

/** Connects to a tool server and returns the tools it offers. */
export function checkMcp(config, secret = {}, timeout = 45000) {
  return config.transport === 'http' ? checkRemote(config, secret, timeout) : checkLocal(config, secret, timeout);
}
