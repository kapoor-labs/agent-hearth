import { post } from '../api.js';
import { go } from '../app.js';
import { button, confirmBox, toast } from '../ui.js';

export const runNow = (id, kind = 'plain') => button('Run now', { icon: 'play', kind, key: `run-${id}`, onclick: async () => {
  try { const { runId } = await post(`/automations/${id}/run`); await go(`/runs/${runId}`); } catch (error) {
    if (error.runId) { toast(error.message, 'alert', { href: `/runs/${error.runId}`, label: 'See that run' }); return; }
    throw error;
  }
} });
export const cancelButton = (run, kind = 'plain') => button('Cancel run', { icon: 'stop', kind, key: `cancel-${run.id}`, onclick: async () => {
  if (!(await confirmBox({ title: 'Cancel this run?', message: 'It stops now. Anything it has already done, such as files it saved or changes it made, stays as it is.', action: 'Cancel run' }))) return;
  await post(`/runs/${run.id}/cancel`);
  toast('Stopping the run.');
} });
export const scheduleButton = (item, done, kind = 'plain') => button(item.scheduleOn ? 'Pause schedule' : 'Turn on schedule', { icon: item.scheduleOn ? 'pause' : 'clock', kind, key: `schedule-${item.id}`, onclick: async () => {
  await post(`/automations/${item.id}/schedule`, { on: !item.scheduleOn });
  toast(item.scheduleOn ? 'Paused. It only runs when you start it.' : 'The schedule is on.');
  await done?.();
} });
export const skipNextButton = (item, done, kind = 'text') => button(item.skipNext ? 'Don’t skip' : 'Skip next run', { icon: item.skipNext ? undefined : 'skip', kind, key: `skip-${item.id}`, onclick: async () => {
  await post(`/automations/${item.id}/skip-next`, { skip: !item.skipNext });
  toast(item.skipNext ? 'The next run will go ahead.' : 'The next scheduled run will be skipped.');
  await done?.();
} });
export const handledButton = (runId, label = 'Mark as done', done) => button(label, { icon: 'check', kind: 'plain', key: `handled-${runId}`, onclick: async () => { await post(`/runs/${runId}/handled`, { handled: true }); await done?.(); } });
