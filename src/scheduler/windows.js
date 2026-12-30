import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { capture } from '../core/exec.js';
import { ensureDir, homePath, instanceSuffix } from '../core/paths.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const folder = () => `\\Hearth${instanceSuffix() ? `-${instanceSuffix()}` : ''}\\`;
const xml = (value) => String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

/** Quotes one argument the way Windows programs read their command line. */
export const quoteArgument = (value) => (/^[^\s"]+$/.test(value) ? value : `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`);

const START = '2025-01-01';

function trigger(schedule) {
  const calendar = (time, body, repeat = '') => `    <CalendarTrigger>${repeat}<StartBoundary>${START}T${time}:00</StartBoundary><Enabled>true</Enabled>${body}</CalendarTrigger>`;
  const daily = '<ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>';
  const repeating = (minutes) => `<Repetition><Interval>PT${minutes}M</Interval><Duration>P1D</Duration><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>`;
  switch (schedule.type) {
    case 'interval': return calendar('00:00', daily, repeating(schedule.minutes));
    case 'hourly': return calendar(`00:${String(schedule.minute).padStart(2, '0')}`, daily, repeating(60));
    case 'daily': return calendar(schedule.time, daily);
    case 'weekly': return calendar(schedule.time, `<ScheduleByWeek><DaysOfWeek>${[...schedule.days].sort().map((day) => `<${DAYS[day]} />`).join('')}</DaysOfWeek><WeeksInterval>1</WeeksInterval></ScheduleByWeek>`);
    default: return calendar(schedule.time, `<ScheduleByMonth><DaysOfMonth><Day>${schedule.day}</Day></DaysOfMonth><Months>${MONTHS.map((month) => `<${month} />`).join('')}</Months></ScheduleByMonth>`);
  }
}

/** Task Scheduler has no environment setting, so a custom home folder travels as an argument. */
export function taskXml({ schedule, command, env = {} }) {
  const [program, ...args] = command;
  // conhost --headless keeps a black console window from flashing up on every run.
  const line = ['--headless', program, ...args, ...(env.HEARTH_HOME ? ['--home', env.HEARTH_HOME] : [])].map(quoteArgument).join(' ');
  const body = (mark) => `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Hearth automation ${mark}</Description></RegistrationInfo>
  <Triggers>
${trigger(schedule)}
  </Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>%SystemRoot%\\System32\\conhost.exe</Command><Arguments>${xml(line)}</Arguments></Exec></Actions>
</Task>
`;
  const mark = crypto.createHash('sha256').update(body('')).digest('hex').slice(0, 12);
  return { xml: body(mark), mark };
}

const powershell = (script) => capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 30000 });

export const taskScheduler = {
  label: 'Windows Task Scheduler',
  runArguments: [],
  async install(entry) {
    const file = path.join(ensureDir(homePath('tmp')), `${entry.id}.xml`);
    fs.writeFileSync(file, `\ufeff${taskXml(entry).xml}`, 'utf16le');
    try {
      const result = await capture('schtasks', ['/Create', '/TN', folder() + entry.id, '/XML', file, '/F'], { timeout: 30000 });
      if (result.code !== 0) throw new Error(`Windows did not accept the schedule: ${(result.stderr || result.stdout).trim()}`);
    } finally { fs.rmSync(file, { force: true }); }
  },
  async remove(id) {
    await capture('schtasks', ['/Delete', '/TN', folder() + id, '/F'], { timeout: 30000 });
  },
  async list() {
    const result = await powershell(`Get-ScheduledTask -TaskPath '${folder()}' -ErrorAction SilentlyContinue | ForEach-Object { $_.TaskName }`);
    return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  },
  async check(entry) {
    const result = await powershell(`$t = Get-ScheduledTask -TaskPath '${folder()}' -TaskName '${entry.id}' -ErrorAction SilentlyContinue; if ($t) { $t.Description; $t.State }`);
    const [description, state] = result.stdout.split(/\r?\n/).map((line) => line.trim());
    if (!description) return 'It is missing from Windows.';
    if (!description.endsWith(taskXml(entry).mark)) return 'Windows has an older version of it.';
    return state === 'Disabled' ? 'It is switched off in Windows.' : '';
  },
  trigger: (id) => capture('schtasks', ['/Run', '/TN', folder() + id]),
};
