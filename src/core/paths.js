import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const isWindows = process.platform === 'win32';

export function appHome() {
  if (process.env.HEARTH_HOME) return path.resolve(process.env.HEARTH_HOME);
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library/Application Support/Hearth');
  if (isWindows) return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'Hearth');
  return path.join(os.homedir(), '.local/share/hearth');
}

/** Keeps schedules and saved passwords of a custom HEARTH_HOME apart from the normal install. */
export function instanceSuffix() {
  if (!process.env.HEARTH_HOME) return '';
  return crypto.createHash('sha256').update(appHome()).digest('hex').slice(0, 8);
}

export const homePath = (...parts) => path.join(appHome(), ...parts);
export const runDir = (runId) => homePath('runs', runId);

/** Project copies live apart from the other data, because some build tools can't handle the space in “Application Support”. */
export const copiesDir = () => (process.platform === 'darwin' && !process.env.HEARTH_HOME ? path.join(os.homedir(), 'Library/Hearth/copies') : homePath('copies'));

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function writeFileAtomic(file, content, mode = 0o600) {
  ensureDir(path.dirname(file));
  const temp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(temp, content, { mode });
  fs.renameSync(temp, file);
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new Error(`${file} can't be read: ${error.message}`);
  }
}

export const writeJson = (file, value) => writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

/** True when `target` is `root` or sits inside it. */
export function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** A folder as the user typed it, with ~ for their home folder. */
export const expandHome = (folder) => String(folder ?? '').trim().replace(/^~(?=$|[\\/])/, os.homedir());
