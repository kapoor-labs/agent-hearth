// Uses this computer's real scheduler and secret store, then removes everything it made. Run it with `npm run test:live`.
import assert from 'node:assert/strict';
import { hearth, sandbox, until } from './helpers.js';

const box = sandbox();
delete process.env.HEARTH_TEST_SECRETS;
const { saveItem } = await import('../src/core/definitions.js');
const { closeDb, one } = await import('../src/core/db.js');
const { scheduleHealth, setSchedule, triggerNow } = await import('../src/scheduler/index.js');
const { saveConnection } = await import('../src/connections/index.js');
const { removeSecret } = await import('../src/connections/secrets.js');

let scheduled = false;
let connection;
try {
  connection = await saveConnection({ name: 'Live check', type: 'apikey', variable: 'LIVE_CHECK_KEY', value: 'pass "word" & more' });
  saveItem('scripts', 'live', { name: 'Live', runtime: 'node', connections: [connection.id], code: "if (process.env.LIVE_CHECK_KEY !== 'pass \"word\" & more') process.exit(4); console.log('Hello from the scheduler');" });
  saveItem('agents', 'helper', { name: 'Helper', instructions: 'Be brief.', permissions: ['read'] });
  saveItem('automations', 'live-check', { name: 'Live check', harness: 'copilot', schedule: { type: 'daily', time: '03:00' }, steps: [
    { type: 'script', ref: 'live', name: 'Live' }, { type: 'agent', ref: 'helper', name: 'Helper', prompt: 'Say hello.' },
  ] });
  scheduled = true;
  await setSchedule('live-check', true);
  assert.deepEqual((await scheduleHealth()).problems, []);
  console.log('Scheduled.');

  await triggerNow('live-check');
  const run = await until(() => one('SELECT * FROM runs WHERE finished_at IS NOT NULL'), 'the scheduled run to finish', 90000);
  assert.equal(run.status, 'succeeded', run.error);
  assert.equal(run.trigger, 'schedule');
  console.log('The scheduler ran it, with its saved key and the stand-in agent.');

  const status = await hearth('status').done;
  assert.match(status.output, /1 scheduled, all in place/);
} finally {
  if (scheduled) await setSchedule('live-check', false);
  if (connection) await removeSecret(connection.id);
}
assert.deepEqual((await scheduleHealth()).problems, []);
closeDb();
box.cleanup();
console.log('Removed again.');
