import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UserError } from '../core/definitions.js';
import { expandHome, isWindows } from '../core/paths.js';

// On a Mac, looking inside these makes the system ask for permission. That should only happen when they are opened.
const PRIVATE = new Set(['Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures']);
const REASONS = { ENOENT: 'This folder doesn’t exist.', ENOTDIR: 'This is a file, not a folder.', EACCES: 'This computer doesn’t let Hearth open that folder.', EPERM: 'This computer doesn’t let Hearth open that folder.' };
const refuse = (field, message) => new UserError(message, { [field]: message });
const works = (promise) => promise.then(() => true, () => false);

function fullPath(folder) {
  const wanted = expandHome(folder) || os.homedir();
  if (!path.isAbsolute(wanted)) throw refuse('path', 'Enter a full path.');
  return path.resolve(wanted);
}

async function places() {
  const home = { name: 'Home', path: os.homedir() };
  if (!isWindows) return [home];
  const drives = [...'CDEFGHIJKLMNOPQRSTUVWXYZAB'].map((letter) => `${letter}:\\`);
  const there = await Promise.all(drives.map((drive) => works(fs.access(drive))));
  return [home, ...drives.filter((_, index) => there[index]).map((drive) => ({ name: drive.slice(0, 2), path: drive }))];
}

/** The folders inside a folder. With `nearest`, one that is gone gives the closest folder above it that is still there. */
export async function listFolders(folder, { nearest = false } = {}) {
  let current = fullPath(folder);
  let entries;
  while (!entries) {
    try { entries = await fs.readdir(current, { withFileTypes: true }); } catch (error) {
      const parent = path.dirname(current);
      if (!nearest || parent === current) throw refuse('path', REASONS[error.code] ?? `This folder can’t be opened (${error.code}).`);
      current = parent;
    }
  }
  const unseen = process.platform === 'darwin' && current === os.homedir() ? PRIVATE : new Set();
  const found = await Promise.all(entries.filter(({ name }) => !/^[.$]/.test(name)).map(async (entry) => {
    const full = path.join(current, entry.name);
    const isFolder = entry.isDirectory() || (entry.isSymbolicLink() && await fs.stat(full).then((stat) => stat.isDirectory(), () => false));
    return isFolder && { name: entry.name, path: full, git: !unseen.has(entry.name) && await works(fs.access(path.join(full, '.git'))) };
  }));
  const parent = path.dirname(current);
  return {
    path: current, name: path.basename(current) || current, parent: parent === current ? null : parent, places: await places(),
    folders: found.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })),
  };
}

export async function createFolder(parent, name) {
  const wanted = String(name ?? '').trim();
  if (!wanted) throw refuse('name', 'Enter a name.');
  if (/[\\/\u0000-\u001f]/.test(wanted) || wanted.startsWith('.') || (isWindows && (/[<>:"|?*]|\.$/.test(wanted) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(wanted)))) throw refuse('name', 'This name can’t be used for a folder.');
  const folder = path.join(fullPath(parent), wanted);
  try { await fs.mkdir(folder); } catch (error) {
    throw refuse('name', error.code === 'EEXIST' ? 'There is already something with this name here.' : 'Hearth can’t make a folder here.');
  }
  return listFolders(folder);
}
