import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, homePath, packageRoot } from '../core/paths.js';

const PARTS = ['bin', 'src', 'templates', 'ui', 'package.json'];

function fingerprint(root) {
  const hash = crypto.createHash('sha256');
  for (const part of ['bin', 'src', 'package.json']) {
    const full = path.join(root, part);
    if (!fs.existsSync(full)) return '';
    const files = fs.statSync(full).isFile() ? [full] : fs.readdirSync(full, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort();
    for (const file of files) hash.update(path.relative(root, file).replaceAll('\\', '/')).update('\0').update(fs.readFileSync(file)).update('\0');
  }
  return hash.digest('hex');
}

/**
 * Schedules must not point at npx's cache or a project folder that may move, so they use a
 * private copy that is refreshed whenever a different version of Hearth opens.
 */
export function refreshAppCopy() {
  const target = homePath('runtime', 'app');
  if (path.resolve(packageRoot) === path.resolve(target) || fingerprint(packageRoot) === fingerprint(target)) return target;
  const temp = `${target}.${process.pid}.new`;
  const old = `${target}.${process.pid}.old`;
  fs.rmSync(temp, { recursive: true, force: true });
  ensureDir(temp);
  for (const part of PARTS) if (fs.existsSync(path.join(packageRoot, part))) fs.cpSync(path.join(packageRoot, part), path.join(temp, part), { recursive: true, dereference: true });
  if (fs.existsSync(target)) fs.renameSync(target, old);
  fs.renameSync(temp, target);
  fs.rmSync(old, { recursive: true, force: true });
  return target;
}
