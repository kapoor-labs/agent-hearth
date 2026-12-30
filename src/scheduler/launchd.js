import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capture } from '../core/exec.js';
import { ensureDir, instanceSuffix, writeFileAtomic } from '../core/paths.js';
import { calendarSlots } from '../core/schedule.js';

const folder = () => path.join(os.homedir(), 'Library/LaunchAgents');
const prefix = () => `com.agent-hearth.${instanceSuffix() ? `i${instanceSuffix()}.` : 'main.'}`;
const labelFor = (id) => prefix() + id;
const fileFor = (id) => path.join(folder(), `${labelFor(id)}.plist`);
const domain = () => `gui/${process.getuid()}`;
const xml = (value) => String(value).replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const KEYS = { minute: 'Minute', hour: 'Hour', day: 'Day', weekday: 'Weekday' };

export function plist({ id, schedule, command, env = {} }) {
  const slots = calendarSlots(schedule).map((slot) => `    <dict>${Object.entries(slot).map(([key, value]) => `<key>${KEYS[key]}</key><integer>${value}</integer>`).join('')}</dict>`);
  const variables = Object.entries(env).map(([key, value]) => `    <key>${xml(key)}</key><string>${xml(value)}</string>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(labelFor(id))}</string>
  <key>ProgramArguments</key>
  <array>
${command.map((part) => `    <string>${xml(part)}</string>`).join('\n')}
  </array>
  <key>StartCalendarInterval</key>
  <array>
${slots.join('\n')}
  </array>
${variables.length ? `  <key>EnvironmentVariables</key>\n  <dict>\n${variables.join('\n')}\n  </dict>\n` : ''}  <key>AbandonProcessGroup</key><true/>
  <key>ProcessType</key><string>Standard</string>
</dict>
</plist>
`;
}

// Hearth's runner detaches itself, so replacing a schedule never ends a run it already started.
export const launchd = {
  label: 'macOS launchd',
  runArguments: ['--background'],
  async install(entry) {
    ensureDir(folder());
    writeFileAtomic(fileFor(entry.id), plist(entry), 0o644);
    await capture('/bin/launchctl', ['bootout', `${domain()}/${labelFor(entry.id)}`]);
    let result;
    for (let attempt = 0; attempt < 8; attempt++) {
      result = await capture('/bin/launchctl', ['bootstrap', domain(), fileFor(entry.id)]);
      if (result.code === 0) return;
      await wait(250 * (attempt + 1));
    }
    throw new Error(`macOS did not accept the schedule: ${result.stderr.trim()}`);
  },
  async remove(id) {
    await capture('/bin/launchctl', ['bootout', `${domain()}/${labelFor(id)}`]);
    fs.rmSync(fileFor(id), { force: true });
  },
  async list() {
    if (!fs.existsSync(folder())) return [];
    return fs.readdirSync(folder()).filter((name) => name.startsWith(prefix()) && name.endsWith('.plist')).map((name) => name.slice(prefix().length, -6));
  },
  async check(entry) {
    if (!fs.existsSync(fileFor(entry.id))) return 'It is missing from macOS.';
    if (fs.readFileSync(fileFor(entry.id), 'utf8') !== plist(entry)) return 'macOS has an older version of it.';
    const loaded = await capture('/bin/launchctl', ['print', `${domain()}/${labelFor(entry.id)}`]);
    return loaded.code === 0 ? '' : 'macOS has it saved but switched off.';
  },
  trigger: (id) => capture('/bin/launchctl', ['kickstart', `${domain()}/${labelFor(id)}`]),
};
