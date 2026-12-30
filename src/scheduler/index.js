import fs from 'node:fs';
import path from 'node:path';
import { listItems, readItem, saveItem, UserError } from '../core/definitions.js';
import { findExecutable } from '../core/environment.js';
import { appHome } from '../core/paths.js';
import { refreshAppCopy } from './app-copy.js';
import { launchd } from './launchd.js';
import { taskScheduler } from './windows.js';

const backend = () => ({ darwin: launchd, win32: taskScheduler })[process.platform];
export const schedulerLabel = () => backend()?.label ?? '';

/** Package managers replace versioned folders on upgrade, so the unversioned link is safer to schedule. */
function nodePath() {
  const linked = findExecutable('node');
  try {
    if (linked && fs.realpathSync(linked) === fs.realpathSync(process.execPath)) return linked;
  } catch { /* use the running one */ }
  return process.execPath;
}

function entryFor(automation, app) {
  return {
    id: automation.id, schedule: automation.schedule,
    command: [nodePath(), '--disable-warning=ExperimentalWarning', path.join(app, 'bin/hearth.js'), 'run', automation.id, '--trigger', 'schedule', ...backend().runArguments],
    env: process.env.HEARTH_HOME ? { HEARTH_HOME: appHome() } : {},
  };
}

const isScheduled = (item) => item && !item.broken && item.scheduleOn && item.schedule.type !== 'manual';

/** Makes the computer's scheduler match one saved automation. */
export async function syncSchedule(id) {
  if (!backend()) throw new UserError('Schedules work on macOS and Windows only.');
  const automation = readItem('automations', id);
  if (automation?.broken) return;
  if (isScheduled(automation)) {
    const entry = entryFor(automation, refreshAppCopy());
    if (await backend().check(entry)) await backend().install(entry);
  } else if (process.platform === 'win32' || (await backend().list()).includes(id)) await backend().remove(id);
}

export async function setSchedule(id, on) {
  const automation = readItem('automations', id);
  if (!automation || automation.broken) throw new UserError('This automation can’t be scheduled.');
  if (on && automation.schedule.type === 'manual') throw new UserError('Choose when it should run first.', { schedule: 'Choose when it should run.' });
  saveItem('automations', id, { ...automation, scheduleOn: on });
  try { await syncSchedule(id); } catch (error) {
    if (on) saveItem('automations', id, { ...automation, scheduleOn: false });
    throw new UserError(error.message);
  }
}

/** Compares every schedule with what the computer really has. */
export async function scheduleHealth() {
  if (!backend()) return { supported: false, label: '', problems: [] };
  const app = refreshAppCopy();
  const items = listItems('automations');
  const wanted = items.filter(isScheduled);
  const problems = (await Promise.all(wanted.map(async (item) => ({ id: item.id, name: item.name, message: await backend().check(entryFor(item, app)) })))).filter((item) => item.message);
  const known = new Set(items.filter((item) => item.broken || isScheduled(item)).map((item) => item.id));
  for (const id of await backend().list()) if (!known.has(id)) problems.push({ id, name: id, message: 'It is still scheduled, but should not be.' });
  return { supported: true, label: backend().label, scheduled: wanted.length, problems };
}

export async function repairSchedules() {
  const { problems = [] } = await scheduleHealth();
  for (const { id } of problems) await (readItem('automations', id) ? syncSchedule(id) : backend().remove(id));
  return scheduleHealth();
}

export const triggerNow = (id) => backend().trigger(id);
