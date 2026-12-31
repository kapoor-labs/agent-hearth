import { get, post, put } from '../api.js';
import { state } from '../state.js';
import { h, redraw } from '../dom.js';
import { folderField } from '../folder.js';
import { button, field, HARNESS, input, modelsOf, pageHead, pills, section, showErrors, suggest, toast } from '../ui.js';
import { harnessPanel } from './harness.js';

export async function settingsView(context) {
  const { page } = context;
  const [settings, harnesses, panel, health] = await Promise.all([get('/settings'), get('/harnesses'), harnessPanel(), get('/schedule-health')]);
  state.settings = settings;
  const make = () => ({ workspace: state.settings.workspace, defaultHarness: state.settings.defaultHarness, defaultModels: { ...state.settings.defaultModels }, approvedRecipients: [...state.settings.approvedRecipients], retentionDays: String(state.settings.retentionDays), webAddress: state.settings.webAddress ?? '' });
  const draft = make();
  let last = JSON.stringify(draft);
  const dirty = () => JSON.stringify(draft) !== last;
  const status = h('span', { class: 'state', role: 'status' });
  const changed = () => { status.textContent = dirty() ? 'Unsaved changes' : ''; };
  context.guard(dirty);
  const set = (key) => (value) => { draft[key] = value; changed(); };
  const model = (id) => { const { control, list } = suggest(draft.defaultModels[id], modelsOf(harnesses.find((entry) => entry.id === id)), (value) => { draft.defaultModels[id] = value; changed(); }, { placeholder: 'Its usual model' }); return h('div', null, field({ label: `${HARNESS[id]} model`, control }), list); };

  const schedules = h('div');
  const drawHealth = (value) => redraw(schedules, [
    h('p', { class: 'field' }, value.supported ? `Schedules are kept by ${value.label}, so they run even when Hearth is closed.` : 'Schedules only work on Mac and Windows. You can still start automations yourself.'),
    value.problems.length > 0 && h('div', { class: 'notice error field' }, h('div', null, value.problems.map((item) => h('p', null, h('b', null, `${item.name}: `), item.message))), button('Repair', { icon: 'refresh', onclick: async () => { const next = await post('/schedule-health/repair'); drawHealth(next); toast(next.problems.length ? 'Some schedules still have a problem.' : 'Repaired.', next.problems.length ? 'alert' : 'check'); } })),
    value.supported && !value.problems.length && h('p', { class: 'quiet' }, 'Everything that should be scheduled is.'),
  ]);
  drawHealth(health);

  const form = h('div', null,
    section('New automations', null, h('div', { class: 'form' }, h('fieldset', null, h('legend', { class: 'legend' }, 'Run agents on'), pills('Run agents on', draft.defaultHarness, Object.entries(HARNESS), set('defaultHarness'))), h('div', { class: 'pair' }, model('copilot'), model('claude')))),
    section('Email', null, h('div', { class: 'form' }, field({ label: 'Approved recipients', name: 'approvedRecipients', control: input(draft.approvedRecipients.join(', '), (value) => set('approvedRecipients')(value.split(/[,;\s]+/).filter(Boolean)), { spellcheck: 'false' }), help: 'Hearth only emails these addresses. Separate them with commas.' }))),
    section('Files', null, h('div', { class: 'form' },
      folderField({ label: 'Workspace folder', name: 'workspace', value: draft.workspace, onchange: set('workspace'), help: 'Your agents, skills, scripts and automations are plain files here, so you can keep them in Git. Changing this doesn’t move existing files.' }),
      field({ label: 'Keep runs for (days)', name: 'retentionDays', control: input(draft.retentionDays, set('retentionDays'), { type: 'number', min: 0, max: 3650, class: 'short' }), help: 'Older logs and results are deleted. 0 keeps everything.' }))),
    section('Web address', null, h('div', { class: 'form' },
      h('p', { class: 'field quiet' }, 'To use Hearth from your phone or another computer, send an https address to it, for example with Cloudflare Tunnel. Put a sign-in in front of it, such as Cloudflare Access, because anyone who gets in can run commands on this computer.'),
      field({ label: 'Address', name: 'webAddress', control: input(draft.webAddress, set('webAddress'), { spellcheck: 'false', autocapitalize: 'off', inputmode: 'url', placeholder: 'hearth.example.com' }), help: h('span', null, 'After saving, run ', h('code', null, 'hearth'), ' in a terminal. It prints a private link to open once on each device. Leave this empty to use Hearth only on this computer.') }))));

  redraw(page, [
    pageHead({ title: 'Settings' }),
    section('Copilot CLI and Claude Code', null, panel), section('Schedules', null, schedules), form,
    section('About', null, h('p', { class: 'field quiet small' }, `Hearth ${settings.version}. Logs, results and history are in `, h('code', null, settings.dataFolder), `. Passwords are in ${settings.secretStore}.`)),
    h('div', { class: 'save-bar' }, status, button('Save', { icon: 'check', onclick: async () => {
      try { state.settings = await put('/settings', { ...draft, retentionDays: draft.retentionDays === '' ? -1 : Number(draft.retentionDays) }); showErrors(form, {}); last = JSON.stringify(draft); changed(); toast('Saved.'); } catch (error) { if (Object.keys(error.fields ?? {}).length) showErrors(form, error.fields); else throw error; }
    } })),
  ]);
}
