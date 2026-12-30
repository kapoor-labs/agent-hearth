import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { all, exec, recordCheck } from '../core/db.js';
import { UserError, isId, slug, usedBy } from '../core/definitions.js';
import { capture } from '../core/exec.js';
import { homePath, readJson, writeJson } from '../core/paths.js';
import { isEmail, loadSettings, saveSettings } from '../core/settings.js';
import { checkMcp } from './mcp.js';
import { getSecret, removeSecret, setSecret } from './secrets.js';
import { checkSmtp, sendMail } from './smtp.js';

const file = () => homePath('connections.json');
const copilotConfig = () => path.join(process.env.COPILOT_HOME || loadSettings().env?.COPILOT_HOME || path.join(os.homedir(), '.copilot'), 'mcp-config.json');

export const loadConnections = () => readJson(file(), []);
export const getConnection = (id) => loadConnections().find((entry) => entry.id === id);

/** Tool servers the user already added to Copilot CLI, including ones with browser sign-ins. */
export function copilotServers() {
  try {
    return Object.keys(readJson(copilotConfig(), {}).mcpServers ?? {});
  } catch { return []; }
}

export function describeConnections() {
  const checks = new Map(all('SELECT * FROM checks').map((row) => [row.id, row]));
  return loadConnections().map((entry) => {
    const check = checks.get(entry.id);
    return {
      ...entry, usedBy: usedBy('connections', entry.id),
      status: check?.checked_at ? { ok: Boolean(check.ok), message: check.message, at: check.checked_at } : null,
      usedAt: check?.used_at ?? null,
    };
  });
}

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,80}$/;
const HEADER = /^[A-Za-z0-9-]{1,80}$/;
const RESERVED = /^(PATH|HOME|SHELL|NODE_OPTIONS|LD_.*|DYLD_.*|HEARTH_.*|COPILOT_HOME|CLAUDE_CONFIG_DIR|SystemRoot|ComSpec)$/i;

/** Secret fields are write-only: an empty value keeps what is saved. */
function mergeSecrets(entries, saved, pattern, label) {
  const result = {};
  for (const { name, value } of entries ?? []) {
    if (!name) continue;
    if (!pattern.test(name)) throw new UserError(`“${name}” can’t be used as a ${label}.`);
    const next = value || saved?.[name];
    if (!next) throw new UserError(`Enter a value for ${name}.`);
    result[name] = next;
  }
  return result;
}

export async function saveConnection(input) {
  const list = loadConnections();
  const previous = input.id ? list.find((entry) => entry.id === input.id) : null;
  if (input.id && !previous) throw new UserError('This connection no longer exists.');
  const name = String(input.name ?? '').trim();
  const id = previous?.id ?? slug(name);
  const fields = {};
  if (!name) fields.name = 'Give it a name.';
  else if (!isId(id)) fields.name = 'Use letters or numbers in the name.';
  else if (!previous && list.some((entry) => entry.id === id)) fields.name = 'You already have a connection with this name.';
  const stopOnProblems = () => { if (Object.keys(fields).length) throw new UserError('Some details are missing.', fields); };
  const saved = (previous && await getSecret(id)) ?? {};
  const type = previous?.type ?? input.type;
  const entry = { id, name, type };
  let secret = null;

  if (type === 'smtp') {
    if (!/^[A-Za-z0-9.-]+$/.test(input.host ?? '')) fields.host = 'Enter the mail server, such as smtp.gmail.com.';
    if (![465, 587, 2525].includes(Number(input.port))) fields.port = 'Use 587 or 465.';
    if (!input.user) fields.user = 'Enter the account you sign in with.';
    if (input.from ? !isEmail(input.from) : input.user && !isEmail(input.user)) fields.from = 'Enter the address mail is sent from.';
    if (!input.password && !saved.password) fields.password = 'Enter the password.';
    if (previous && !input.password && (input.host !== previous.host || input.user !== previous.user)) fields.password = 'Enter the password again, because the server or account changed.';
    stopOnProblems();
    Object.assign(entry, { host: input.host, port: Number(input.port), user: input.user, from: input.from || input.user });
    secret = { password: (input.password || saved.password).replace(/^\s+|\s+$/g, '') };
  } else if (type === 'mcp') {
    if (input.transport === 'http') {
      const url = URL.canParse(input.url) ? new URL(input.url) : null;
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url?.hostname);
      if (!url) fields.url = 'Enter a full address, starting with https://';
      else if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) fields.url = 'Use https:// for servers outside this computer.';
      stopOnProblems();
      if (previous?.url && new URL(previous.url).origin !== url.origin && (input.headers ?? []).some((item) => item.name && !item.value)) throw new UserError('Enter the header values again, because the server address changed.');
      Object.assign(entry, { transport: 'http', url: url.href });
      secret = { headers: mergeSecrets(input.headers, saved.headers, HEADER, 'header name') };
      entry.headerNames = Object.keys(secret.headers);
    } else {
      if (!String(input.command ?? '').trim()) fields.command = 'Enter the program that starts the server, such as npx.';
      stopOnProblems();
      Object.assign(entry, { transport: 'stdio', command: input.command.trim(), args: (input.args ?? []).map(String) });
      secret = { env: mergeSecrets(input.env, saved.env, VARIABLE, 'variable name') };
      entry.envNames = Object.keys(secret.env);
    }
  } else if (type === 'copilot-mcp') {
    if (!copilotServers().includes(input.server)) fields.server = 'Choose one of the servers set up in Copilot CLI.';
    stopOnProblems();
    entry.server = input.server;
  } else if (type === 'apikey') {
    if (!VARIABLE.test(input.variable ?? '') || RESERVED.test(input.variable)) fields.variable = 'Use a name such as WEATHER_API_KEY.';
    if (!input.value && !saved.value) fields.value = 'Paste the key.';
    stopOnProblems();
    entry.variable = input.variable;
    secret = { value: input.value || saved.value };
  } else throw new UserError('Choose a connection type.');

  if (secret) await setSecret(id, secret);
  writeJson(file(), previous ? list.map((item) => (item.id === id ? entry : item)) : [...list, entry]);
  exec('DELETE FROM checks WHERE id = ?', id);
  return entry;
}

export async function deleteConnection(id) {
  const uses = usedBy('connections', id);
  if (uses.length) throw new UserError(`Still used by ${uses.map((use) => use.name).join(', ')}. Remove it there first.`);
  await removeSecret(id);
  writeJson(file(), loadConnections().filter((entry) => entry.id !== id));
  exec('DELETE FROM checks WHERE id = ?', id);
}

const REASONS = {
  ECONNREFUSED: (where) => `Nothing is answering at ${where}. Check the address and port.`,
  ENOTFOUND: (where) => `There is no server called ${where}. Check the address, and that you are online.`,
  EAI_AGAIN: (where) => `Hearth could not look up ${where}. Check that you are online.`,
  ETIMEDOUT: (where) => `${where} did not answer in time.`,
  ECONNRESET: (where) => `${where} closed the connection.`,
};

/** Turns a system error such as ECONNREFUSED into something the user can act on. */
function plainError(error, entry) {
  const cause = error.cause ?? error;
  const code = cause.code ?? cause.errors?.[0]?.code;
  const where = entry.type === 'smtp' ? entry.host : URL.canParse(entry.url) ? new URL(entry.url).host : entry.name;
  if (REASONS[code]) return REASONS[code](where);
  if (/^(CERT_|ERR_TLS|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_)/.test(code)) return `The security certificate of ${where} could not be checked: ${cause.message}`;
  return error.message === 'fetch failed' ? `${where} could not be reached: ${cause.message}` : error.message;
}

export async function testConnection(id) {
  const entry = getConnection(id);
  if (!entry) throw new UserError('This connection no longer exists.');
  let ok = true;
  let message;
  try {
    const secret = await getSecret(id);
    if (entry.type !== 'copilot-mcp' && !secret) throw new Error('The saved password is missing. Enter it again.');
    if (entry.type === 'smtp') {
      await checkSmtp({ ...entry, password: secret.password });
      message = 'Signed in. No email was sent.';
    } else if (entry.type === 'mcp') {
      const tools = await checkMcp(entry, secret);
      message = `Connected. ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}: ${tools.slice(0, 6).map((tool) => tool.name).join(', ')}${tools.length > 6 ? ', …' : ''}`;
    } else if (entry.type === 'copilot-mcp') {
      ok = copilotServers().includes(entry.server);
      message = ok ? 'Still set up in Copilot CLI. Its sign-in is checked when an agent uses it.' : 'No longer set up in Copilot CLI.';
    } else message = 'The key is saved. Hearth can’t tell whether the service accepts it.';
  } catch (error) {
    ok = false;
    message = plainError(error, entry);
  }
  recordCheck(id, ok, message);
  return { ok, message };
}

export async function sendTestEmail(id, to) {
  await deliver(id, { to, subject: 'Hearth can send you email', text: 'This is the test email you asked for. Your automations can now email you their results.', html: '<p>This is the test email you asked for. Your automations can now email you their results.</p>' });
}

/** The only way mail leaves Hearth. Recipients must be on the approved list. */
export async function deliver(id, message) {
  const entry = getConnection(id);
  if (entry?.type !== 'smtp') throw new UserError('The email connection no longer exists.');
  if (!loadSettings().approvedRecipients.includes(String(message.to).toLowerCase())) throw new UserError(`${message.to} is not on the approved recipients list.`);
  const secret = await getSecret(id);
  if (!secret) throw new UserError('The email password is missing. Enter it again in Connections.');
  try {
    await sendMail({ ...entry, password: secret.password }, message);
  } catch (error) { throw new UserError(plainError(error, entry)); }
}

/** Collects what one step may use: variables, tool servers and the values to hide in its logs. */
export async function resolveConnections(ids) {
  const resolved = { env: {}, mcpServers: {}, copilotServers: [], secrets: [] };
  for (const id of ids) {
    const entry = getConnection(id);
    if (!entry) throw new UserError(`The connection “${id}” no longer exists.`);
    if (entry.type === 'copilot-mcp') { resolved.copilotServers.push(entry.server); continue; }
    const secret = await getSecret(id);
    if (!secret) throw new UserError(`The saved password for “${entry.name}” is missing. Enter it again in Connections.`);
    if (entry.type === 'apikey') { resolved.env[entry.variable] = secret.value; resolved.secrets.push(secret.value); }
    if (entry.type === 'mcp') {
      resolved.mcpServers[id] = entry.transport === 'http'
        ? { type: 'http', url: entry.url, headers: secret.headers }
        : { type: 'stdio', command: entry.command, args: entry.args, env: secret.env };
      for (const value of Object.values({ ...secret.headers, ...secret.env })) resolved.secrets.push(value, value.replace(/^(Bearer|Basic|token)\s+/i, ''));
    }
    if (entry.type === 'smtp') {
      Object.assign(resolved.env, { SMTP_HOST: entry.host, SMTP_PORT: String(entry.port), SMTP_USER: entry.user, SMTP_FROM: entry.from, SMTP_PASS: secret.password });
      resolved.secrets.push(secret.password);
    }
  }
  return resolved;
}

const LEGACY_ITEM = 'automation-agents-smtp';

function parseEnvFile(source) {
  const values = {};
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

const legacyPassword = async () => {
  if (process.platform !== 'darwin') return null;
  const result = await capture('/usr/bin/security', ['find-generic-password', '-s', LEGACY_ITEM, '-w']);
  return result.code === 0 ? result.stdout.replace(/\r?\n$/, '') : null;
};

/** Reads mail settings from an older .env file. The password is only reported as found or not. */
export async function readMailSettings(envFile) {
  const resolved = String(envFile ?? '').trim().replace(/^~(?=[\\/])/, os.homedir());
  if (!path.isAbsolute(resolved) || !fs.existsSync(resolved)) throw new UserError('That file does not exist.', { file: 'Enter the full path to the .env file.' });
  const values = parseEnvFile(fs.readFileSync(resolved, 'utf8'));
  if (!values.SMTP_HOST || !values.SMTP_USER) throw new UserError('No mail settings were found in that file.', { file: 'It needs SMTP_HOST and SMTP_USER.' });
  const password = await legacyPassword() || values.SMTP_PASS;
  return { values, password };
}

export async function importMail(envFile) {
  const { values, password } = await readMailSettings(envFile);
  if (!password) throw new UserError('The settings were found, but no saved password. Add the email connection by hand with an app password.');
  const existing = loadConnections().find((entry) => entry.type === 'smtp' && entry.user === values.SMTP_USER);
  const gmail = values.SMTP_HOST.includes('gmail') || values.SMTP_HOST.includes('google');
  const entry = await saveConnection({
    id: existing?.id, name: existing?.name ?? (gmail ? 'Gmail' : 'Email'), type: 'smtp', host: values.SMTP_HOST, port: values.SMTP_PORT || 587,
    user: values.SMTP_USER, from: isEmail(values.SMTP_FROM) ? values.SMTP_FROM : values.SMTP_USER, password,
  });
  const recipient = String(values.REPORT_TO || values.SMTP_USER).toLowerCase();
  if (isEmail(recipient)) saveSettings({ approvedRecipients: [...new Set([...loadSettings().approvedRecipients, recipient])] });
  return { connection: entry, recipient };
}
