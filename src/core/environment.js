import fs from 'node:fs';
import path from 'node:path';
import { isInside, isWindows } from './paths.js';
import { loadSettings, saveSettings } from './settings.js';

// Scheduled and manual runs must behave the same, so steps never inherit the caller's whole
// environment. They get these basics plus the values captured when the app was last opened.
const BASICS = [
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR',
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'USERNAME',
  'HOMEDRIVE', 'HOMEPATH', 'TEMP', 'TMP', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
];
const CAPTURED = [
  'PATH', 'GIT_EXEC_PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'COPILOT_HOME', 'CLAUDE_CONFIG_DIR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE',
];

const lookup = (env, name) => env[name] ?? (isWindows ? env[Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase())] : undefined);

export function captureEnvironment() {
  const env = {};
  for (const name of CAPTURED) {
    const value = lookup(process.env, name);
    const hasCredentials = /proxy/i.test(name) && value?.includes('@');
    if (value && !hasCredentials) env[name] = value;
  }
  return saveSettings({ env });
}

export function stepEnvironment(settings = loadSettings()) {
  const env = {};
  for (const name of [...BASICS, ...CAPTURED]) {
    const value = settings.env?.[name] ?? lookup(process.env, name);
    if (value) env[name] = value;
  }
  // A Git bundled with another app can't reach GitHub without this, and any other Git would be broken by it.
  const bundled = env.GIT_EXEC_PATH && findExecutable('git', env);
  if (env.GIT_EXEC_PATH && !(bundled && fs.existsSync(env.GIT_EXEC_PATH) && isInside(path.dirname(path.dirname(bundled)), env.GIT_EXEC_PATH))) delete env.GIT_EXEC_PATH;
  env.LANG ??= isWindows ? undefined : 'en_US.UTF-8';
  if (env.LANG === undefined) delete env.LANG;
  return env;
}

export function findExecutable(name, env = stepEnvironment()) {
  const extensions = isWindows ? ['', ...(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')] : [''];
  const folders = path.isAbsolute(name) ? [''] : (env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const folder of folders) {
    for (const extension of extensions) {
      const candidate = folder ? path.join(folder, name + extension) : name + extension;
      // npm puts an extensionless shell script next to its .cmd file; Windows can't start that one.
      if (isWindows && !path.extname(candidate)) continue;
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (!isWindows) fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch { /* keep looking */ }
    }
  }
  return null;
}
