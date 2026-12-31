import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { homePath, readJson, writeJson } from './paths.js';

const file = () => homePath('settings.json');

// Copilot CLI (seen in 1.0.129) answers "No supported model available" when “auto” meets a custom agent,
// and every agent step runs as one. Saved “auto” values are treated as "not chosen".
export const COPILOT_MODEL = 'claude-sonnet-5.5';
const chosen = (id, model) => (id === 'copilot' && model === 'auto' ? '' : model);

const defaults = () => ({
  workspace: process.env.HEARTH_HOME ? homePath('library') : path.join(os.homedir(), 'Hearth'),
  onboarded: false,
  defaultHarness: 'copilot',
  defaultModels: { copilot: COPILOT_MODEL, claude: '' },
  approvedRecipients: [],
  retentionDays: 60,
  webAddress: '',
  env: {},
});

export function loadSettings() {
  const saved = readJson(file(), {});
  const base = defaults();
  const defaultModels = { ...base.defaultModels, ...saved.defaultModels };
  defaultModels.copilot = chosen('copilot', defaultModels.copilot) || COPILOT_MODEL;
  return { ...base, ...saved, defaultModels };
}

/** The first model someone picked, or the default for this CLI. */
export function modelFor(id, ...picks) {
  return picks.map((model) => chosen(id, model)).find(Boolean) || loadSettings().defaultModels[id];
}

export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  writeJson(file(), next);
  return next;
}

export function accessKey() {
  const settings = loadSettings();
  if (settings.accessKey) return settings.accessKey;
  return saveSettings({ accessKey: crypto.randomBytes(24).toString('base64url') }).accessKey;
}

/** Turns “dashboard.example.com” or “https://dashboard.example.com/” into its host name. Null when it is neither. */
export function webHost(value) {
  const given = String(value ?? '').trim();
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(given) ? given : `https://${given}`);
    const plain = url.protocol === 'https:' && !url.port && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
    return plain && /^([a-z\d]([a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]*[a-z\d]$/.test(url.hostname) ? url.hostname : null;
  } catch { return null; }
}

export function isEmail(value) {
  return typeof value === 'string' && value.length < 255 && /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/.test(value);
}
