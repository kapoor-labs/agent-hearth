#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [major] = process.versions.node.split('.').map(Number);
if (major < 24) {
  console.error(`Hearth needs Node.js 24 or newer. You have ${process.versions.node}. Get the latest from https://nodejs.org`);
  process.exit(1);
}

const args = process.argv.slice(2);
const flag = (name) => { const index = args.indexOf(name); if (index < 0) return false; args.splice(index, 1); return true; };
const option = (name) => { const index = args.indexOf(name); if (index < 0) return undefined; return args.splice(index, 2)[1] ?? ''; };

const home = option('--home');
if (home) process.env.HEARTH_HOME = home;

const HELP = `Hearth: create, schedule and watch AI automations on this computer.

  hearth                      Open the app
  hearth --port 4180          Use another port
  hearth --no-open            Start without opening a browser
  hearth list                 Show your automations
  hearth run <automation>     Run one now and wait for it
    --folder <path>           The project to work on, if the automation asks for one
    --requirements <text>     What to build, if it asks for that. @file.md reads a file
  hearth cancel <run>         Cancel a run
  hearth status               Show what is running and check the schedules`;

async function main() {
  if (flag('--help') || flag('-h') || args[0] === 'help') return console.log(HELP);
  if (flag('--version') || flag('-v')) return console.log((await import('../package.json', { with: { type: 'json' } })).default.version);
  const port = option('--port');
  const open = !flag('--no-open');
  if (port !== undefined && !(Number(port) > 0 && Number(port) < 65536)) throw new Error('--port needs a number from 1 to 65535.');
  const [command] = args;

  if (command === 'run') {
    const runId = option('--run-id');
    const trigger = option('--trigger');
    const background = flag('--background');
    const [folder, requirements] = [option('--folder'), option('--requirements')];
    const given = {
      folder: folder && path.resolve(folder.replace(/^~(?=$|[\\/])/, os.homedir())),
      requirements: requirements?.startsWith('@') ? fs.readFileSync(requirements.slice(1), 'utf8') : requirements,
    };
    const id = args[1];
    if (!id && !runId) throw new Error('Say which automation to run. “hearth list” shows them.');
    if (background) {
      const { detachRunner } = await import('../src/runner/start.js');
      detachRunner([id, '--trigger', trigger ?? 'manual', ...(given.folder ? ['--folder', given.folder] : []), ...(given.requirements ? ['--requirements', given.requirements] : [])]);
      return undefined;
    }
    const { runAutomation } = await import('../src/runner/run.js');
    const run = await runAutomation(id, { trigger: trigger ?? 'cli', runId, given });
    if (!trigger && !runId) console.log(`${run.automation_name}: ${run.status}${run.outcome ? `, ${run.outcome}` : ''}\n${run.error || run.summary || ''}`.trim());
    process.exitCode = ['succeeded', 'skipped'].includes(run.status) ? 0 : 1;
  } else if (command === 'list') {
    const { listItems } = await import('../src/core/definitions.js');
    const { describeSchedule } = await import('../src/core/schedule.js');
    const items = listItems('automations');
    if (!items.length) console.log('No automations yet. Run “hearth” to open the app and add one.');
    for (const item of items) console.log(`${item.id}  ${item.broken ? 'needs fixing' : item.scheduleOn ? describeSchedule(item.schedule) : 'not scheduled'}`);
  } else if (command === 'cancel') {
    const { cancelRun } = await import('../src/runner/start.js');
    cancelRun(args[1]);
    console.log('Cancelling.');
  } else if (command === 'status') {
    const { all } = await import('../src/core/db.js');
    const { recover } = await import('../src/runner/recover.js');
    const { scheduleHealth } = await import('../src/scheduler/index.js');
    await recover();
    for (const run of all("SELECT * FROM runs WHERE status IN ('queued', 'running')")) console.log(`${run.status}  ${run.automation_name}  ${run.id}`);
    const { problems, scheduled = 0 } = await scheduleHealth();
    console.log(problems.length ? problems.map((item) => `${item.name}: ${item.message}`).join('\n') : `${scheduled} scheduled, all in place.`);
  } else if (!command || command === 'open' || command === 'start') {
    const { openApp } = await import('../src/server/index.js');
    await openApp({ port: Number(port) || 4177, open });
  } else throw new Error(`Hearth doesn't know “${command}”.\n\n${HELP}`);
  return undefined;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
