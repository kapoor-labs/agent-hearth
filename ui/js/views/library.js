import { get, post, put, remove } from '../api.js';
import { go } from '../app.js';
import { state } from '../state.js';
import { h, redraw } from '../dom.js';
import { area, button, check, codeArea, confirmBox, emptyState, field, HARNESS, input, linkButton, modelsOf, pageHead, pills, plural, section, showErrors, stamp, suggest, ticking, toast, uid } from '../ui.js';
import { cancelButton } from './actions.js';
import { eventItem } from './run.js';

const KINDS = {
  agents: { one: 'agent', title: 'Agents', about: 'An agent is a set of instructions, plus what it may do. It runs on Copilot CLI or Claude Code.' },
  skills: { one: 'skill', title: 'Skills', about: 'A skill teaches agents how to do one kind of task. An agent reads it when it needs it.' },
  scripts: { one: 'script', title: 'Scripts', about: 'A script does exact work, such as fetching data or moving files. It uses no AI allowance.' },
};
const LANGUAGES = [['node', 'JavaScript'], ['python', 'Python'], ['bash', 'Bash'], ['powershell', 'PowerShell']];
const STARTS = {
  node: `import fs from 'node:fs';\nimport path from 'node:path';\n\n// Files from the step before are in HEARTH_INPUT_DIR.\n// Anything saved in HEARTH_OUTPUT_DIR goes to the next step.\nconst { HEARTH_OUTPUT_DIR, HEARTH_OUTCOME_FILE } = process.env;\n\nfs.writeFileSync(path.join(HEARTH_OUTPUT_DIR, 'result.md'), '# Hello\\n');\n\n// Outcome is results, nothing or review. Add stop: true to end the run early.\nfs.writeFileSync(HEARTH_OUTCOME_FILE, JSON.stringify({ outcome: 'results', summary: 'Said hello' }));\n`,
  python: `import json, os, pathlib\n\n# Files from the step before are in HEARTH_INPUT_DIR.\n# Anything saved in HEARTH_OUTPUT_DIR goes to the next step.\noutput = pathlib.Path(os.environ["HEARTH_OUTPUT_DIR"])\n(output / "result.md").write_text("# Hello\\n")\n\n# Outcome is results, nothing or review. Add "stop": True to end the run early.\npathlib.Path(os.environ["HEARTH_OUTCOME_FILE"]).write_text(json.dumps({"outcome": "results", "summary": "Said hello"}))\n`,
  bash: `set -euo pipefail\n\n# Files from the step before are in $HEARTH_INPUT_DIR.\n# Anything saved in $HEARTH_OUTPUT_DIR goes to the next step.\necho "# Hello" > "$HEARTH_OUTPUT_DIR/result.md"\n\n# Outcome is results, nothing or review. Add "stop": true to end the run early.\necho '{"outcome": "results", "summary": "Said hello"}' > "$HEARTH_OUTCOME_FILE"\n`,
  powershell: `$ErrorActionPreference = 'Stop'\n\n# Files from the step before are in $env:HEARTH_INPUT_DIR.\n# Anything saved in $env:HEARTH_OUTPUT_DIR goes to the next step.\nSet-Content (Join-Path $env:HEARTH_OUTPUT_DIR 'result.md') '# Hello'\n\n# Outcome is results, nothing or review. Add stop = $true to end the run early.\n@{ outcome = 'results'; summary = 'Said hello' } | ConvertTo-Json | Set-Content $env:HEARTH_OUTCOME_FILE\n`,
};
const PERMISSIONS = [
  ['read', 'Read files', 'In the folder the automation works in.'], ['write', 'Change files', 'Create, edit and delete files.'],
  ['shell', 'Run commands', 'Anything you could run in a terminal. Only allow this if you need it.'], ['web', 'Use the web', 'Search, and open pages.'],
];
const TYPE = { smtp: 'Email', mcp: 'Tool server', 'copilot-mcp': 'Tool server from Copilot CLI', apikey: 'API key' };

const blank = (kind) => ({
  agents: { name: '', description: '', instructions: '', models: { copilot: '', claude: '' }, permissions: ['read'], skills: [], connections: [] },
  skills: { name: '', description: '', instructions: '' },
  scripts: { name: '', description: '', runtime: state.settings?.platform === 'win32' ? 'powershell' : 'node', platforms: [], inputs: [], connections: [], code: STARTS[state.settings?.platform === 'win32' ? 'powershell' : 'node'] },
}[kind]);

async function choices(kind) {
  if (kind === 'skills') return {};
  const [{ connections }, skills, harnesses] = await Promise.all([get('/connections'), kind === 'agents' ? get('/skills') : [], kind === 'agents' ? get('/harnesses') : []]);
  return { connections, skills, harnesses };
}
const toggle = (list, value, on) => (on ? [...list, value] : list.filter((item) => item !== value));

/** The fields for one agent, skill or script. It edits `draft` directly. */
export function itemForm(kind, draft, { connections = [], skills = [], harnesses = [] }, changed) {
  const root = h('div', { class: 'form' });
  const set = (key, again) => (value) => { draft[key] = value; changed(); if (again) draw(); };
  const usable = connections.filter((entry) => draft.connections?.includes(entry.id) || (kind === 'agents' ? entry.type !== 'smtp' : ['smtp', 'apikey'].includes(entry.type)));
  const connectionList = () => h('fieldset', { 'data-field': 'connections' }, h('legend', { class: 'legend' }, 'Connections'),
    usable.length ? usable.map((entry) => check(entry.name, kind === 'scripts' && entry.type === 'smtp' ? 'Email, as SMTP_HOST, SMTP_USER and SMTP_PASS' : entry.type === 'apikey' ? `API key, as ${entry.variable}` : entry.type === 'copilot-mcp' ? 'Tool server from Copilot CLI. Works with Copilot only.' : TYPE[entry.type], draft.connections.includes(entry.id), (on) => { draft.connections = toggle(draft.connections, entry.id, on); changed(); }))
      : h('p', { class: 'help' }, kind === 'agents' ? 'No tool servers or API keys yet. ' : 'No API keys or email yet. ', h('a', { href: '/connections/new', target: '_blank' }, 'Add one in a new tab')));

  function draw() {
    const common = [
      field({ label: 'Name', name: 'name', control: input(draft.name, set('name'), { maxlength: 80, readonly: kind === 'skills' && Boolean(draft.id) }), help: kind === 'skills' && draft.id ? 'A skill’s name can’t change, because agents call it by name.' : undefined }),
      field({ label: kind === 'skills' ? 'When to use it' : 'Description', name: 'description', optional: kind !== 'skills', control: input(draft.description, set('description')), help: kind === 'skills' ? 'Agents read this to decide whether to open the skill. For example: “Use when writing release notes”.' : undefined }),
    ];
    const parts = {
      agents: () => [
        field({ label: 'Instructions', name: 'instructions', control: area(draft.instructions, set('instructions'), { class: 'long' }), help: 'Who the agent is and how it should work. What to do on a given run goes in the automation step.' }),
        h('fieldset', null, h('legend', { class: 'legend' }, 'What it may do'), PERMISSIONS.map(([key, label, help]) => check(label, help, draft.permissions.includes(key), (on) => { draft.permissions = toggle(draft.permissions, key, on); changed(); })), h('p', { class: 'help' }, 'Anything not allowed is refused, because nobody is there to ask during a scheduled run.')),
        h('fieldset', null, h('legend', { class: 'legend' }, 'Skills'), skills.length ? skills.map((skill) => check(skill.name, skill.description, draft.skills.includes(skill.id), (on) => { draft.skills = toggle(draft.skills, skill.id, on); changed(); })) : h('p', { class: 'help' }, 'No skills yet. ', h('a', { href: '/library/skills/new', target: '_blank' }, 'Write one in a new tab'))),
        connectionList(),
        h('details', { class: 'field', 'data-key': 'models' }, h('summary', null, 'Models'), h('div', { class: 'pair' }, ['copilot', 'claude'].map((id) => {
          const { control, list } = suggest(draft.models[id], modelsOf(harnesses.find((entry) => entry.id === id)), (value) => { draft.models[id] = value; changed(); }, { placeholder: state.settings?.defaultModels[id] || 'Its usual model' });
          return h('div', null, field({ label: `On ${HARNESS[id]}`, optional: true, control }), list);
        })), h('p', { class: 'help quiet small' }, 'Leave these empty to use the models chosen in Settings. Your plan decides which ones work.')),
      ],
      skills: () => [
        field({ label: 'Instructions', name: 'instructions', control: area(draft.instructions, set('instructions'), { class: 'long' }), help: 'Step by step, in Markdown.' }),
        draft.files?.length > 0 && h('div', { class: 'field' }, h('p', { class: 'legend' }, 'Other files in this skill'), h('p', { class: 'help' }, draft.files.join(', ')), h('p', { class: 'help' }, 'In ', h('code', null, draft.folder))),
      ],
      scripts: () => [
        h('fieldset', { 'data-field': 'runtime' }, h('legend', { class: 'legend' }, 'Language'), pills('Language', draft.runtime, LANGUAGES, (value) => {
          if (!draft.code.trim() || draft.code === STARTS[draft.runtime]) draft.code = STARTS[value];
          set('runtime', true)(value);
        })),
        field({ label: 'Code', name: 'code', control: codeArea(draft.code, set('code')), help: 'It runs as you, with everything your account can do. Tab indents. Press Esc, then Tab, to move on.' }),
        h('fieldset', { 'data-field': 'inputs' }, h('legend', { class: 'legend' }, 'Inputs'), h('p', { class: 'help' }, 'Values each automation can set. The script reads them as HEARTH_INPUT_ and the name in capitals.'),
          draft.inputs.map((entry, index) => {
            const edit = (key) => (value) => { entry[key] = value; changed(); };
            const named = (label, control) => { control.id = uid(); return h('div', { class: 'field' }, h('label', { for: control.id }, label), control); };
            return h('div', { class: 'input-row' }, named('Name', input(entry.name, edit('name'), { 'data-key': `input-${index}`, spellcheck: 'false', placeholder: 'folder' })), named('Label', input(entry.label, edit('label'), { placeholder: 'Folder to read' })), named('Usual value', input(entry.default, edit('default'))),
              check('Required', '', entry.required, edit('required')), button(`Remove input ${entry.name || index + 1}`, { icon: 'trash', kind: 'plain icon-only', onclick: () => { draft.inputs.splice(index, 1); changed(); draw(); } }));
          }), button('Add input', { icon: 'plus', kind: 'plain', onclick: () => { draft.inputs.push({ name: '', label: '', default: '', required: false }); changed(); draw(); root.querySelector(`[data-key="input-${draft.inputs.length - 1}"]`).focus(); } })),
        connectionList(),
        h('fieldset', null, h('legend', { class: 'legend' }, 'Works on'), pills('Works on', draft.platforms.length === 1 ? draft.platforms[0] : '', [['', 'Mac and Windows'], ['darwin', 'Mac only'], ['win32', 'Windows only']], (value) => set('platforms')(value ? [value] : []))),
      ],
    }[kind]();
    redraw(root, [common, parts]);
  }
  draw();
  return root;
}

/** Creates an agent or script without leaving an unsaved automation. Resolves to the new item, or null. */
export async function createInDialog(kind) {
  const options = await choices(kind);
  return new Promise((resolve) => {
    const draft = blank(kind);
    let dirty = false;
    let made = null;
    const heading = uid('dialog');
    const form = itemForm(kind, draft, options, () => { dirty = true; });
    const close = async () => { if (!dirty || await confirmBox({ title: 'Close without saving?', message: 'What you wrote here will be lost.', action: 'Close' })) box.close(); };
    const box = h('dialog', { class: 'wide', 'aria-labelledby': heading, oncancel: (event) => { event.preventDefault(); close(); } }, h('h2', { id: heading }, `New ${KINDS[kind].one}`), form,
      h('div', { class: 'save-bar' }, button('Go back', { kind: 'plain', onclick: close }), button(`Save ${KINDS[kind].one}`, { icon: 'check', onclick: async () => {
        try { made = await post(`/${kind}`, draft); box.close(); } catch (error) { if (Object.keys(error.fields ?? {}).length) showErrors(form, error.fields); else throw error; }
      } })));
    box.addEventListener('close', () => { box.remove(); resolve(made); });
    document.body.append(box);
    box.showModal();
  });
}

export async function libraryView(context, kind = 'agents') {
  const { page } = context;
  const { one, title, about } = KINDS[kind];
  context.title(title);
  await context.live(() => get(`/${kind}`), (items) => redraw(page, [
    pageHead({ title: 'Library', lede: about, actions: [linkButton('Import', '/library/import', { icon: 'download', kind: 'plain' }), linkButton(`New ${one}`, `/library/${kind}/new`, { icon: 'plus' })] }),
    h('nav', { class: 'pills', 'aria-label': 'Library sections' }, Object.entries(KINDS).map(([key, entry]) => h('a', { class: 'pill', href: `/library/${key}`, 'data-key': key, 'aria-current': key === kind && 'page' }, entry.title))),
    items.length ? h('ul', { class: 'rows field' }, items.map((item) => h('li', { class: 'row link-row' }, h('div', null, h('h3', null, h('a', { href: `/library/${kind}/${item.id}`, 'data-key': item.id }, item.name)), h('p', { class: 'sub' }, item.broken || item.description), kind !== 'skills' && !item.broken && h('p', { class: 'meta' }, kind === 'agents' ? h('span', null, item.permissions.length ? `May ${item.permissions.map((key) => PERMISSIONS.find(([id]) => id === key)[1].toLowerCase()).join(', ')}` : 'May only write replies') : h('span', null, LANGUAGES.find(([id]) => id === item.runtime)?.[1]))),
      h('span', { class: 'small quiet' }, item.usedBy.length ? `Used in ${plural(item.usedBy.length, kind === 'skills' ? 'agent' : 'automation')}` : 'Not used yet'))))
      : emptyState(`No ${kind} yet`, kind === 'scripts' ? 'Write one here, or start with an example automation that brings its own.' : 'Write one here, or import what you already use with Copilot CLI or Claude Code.', linkButton(`Write ${kind === 'agents' ? 'an agent' : `a ${one}`}`, `/library/${kind}/new`, { kind: 'plain' }), kind !== 'scripts' && linkButton('Look for existing ones', '/library/import', { kind: 'plain' })),
  ]));
}

function tryPanel(context, kind, draft, isDirty) {
  const values = Object.fromEntries((draft.inputs ?? []).map((entry) => [entry.name, entry.default]));
  let prompt = '';
  let harness = state.settings?.defaultHarness ?? 'copilot';
  let runId;
  let events = [];
  const output = h('div', { 'aria-live': 'off' });
  const form = h('div', { class: 'form' });
  const drawForm = () => {
    redraw(form, [
      kind === 'scripts' ? (draft.inputs ?? []).filter((entry) => entry.name).map((entry) => field({ label: entry.label || entry.name, optional: !entry.required, control: input(values[entry.name] ?? entry.default, (value) => { values[entry.name] = value; }) }))
        : [field({ label: 'Ask it something', name: 'prompt', control: area(prompt, (value) => { prompt = value; }) }), h('fieldset', null, h('legend', { class: 'legend' }, 'Run on'), pills('Run on', harness, Object.entries(HARNESS), (value) => { harness = value; }))],
      h('div', { class: 'actions field' }, button('Try it', { icon: 'play', kind: 'plain', onclick: async () => {
        if (kind === 'skills' && isDirty()) { toast('Save your changes first, then try it.', 'alert'); return; }
        try {
          ({ runId } = await post('/try', { kind, item: draft, prompt, inputs: values, harness }));
          events = [];
          showErrors(form, {});
          await refresh();
        } catch (error) { if (error.fields?.prompt) showErrors(form, error.fields); else throw error; }
      } }), h('span', { class: 'small quiet' }, kind === 'scripts' ? 'Runs what is in the editor now, saved or not.' : 'Uses some of your AI allowance.')),
    ]);
  };
  const refresh = async () => {
    if (!runId) return;
    const mine = runId;
    const [run, fresh] = await Promise.all([get(`/runs/${mine}`), get(`/runs/${mine}/events?after=${events.at(-1)?.id ?? 0}`)]);
    if (mine !== runId) return;
    events.push(...fresh.filter((event) => event.id > (events.at(-1)?.id ?? 0)));
    redraw(output, h('div', { class: 'section' }, h('div', { class: 'actions', role: 'status' }, stamp(run), ticking(run), !run.finished_at && cancelButton(run), h('a', { href: `/runs/${mine}`, target: '_blank' }, 'Full run')),
      run.error && h('p', { class: 'notice error field' }, run.error), h('ol', { class: 'log field' }, events.map(eventItem))));
  };
  // Script inputs change as the form is edited, so they are read again when this opens.
  const box = h('details', { class: 'section', 'data-key': 'try', ontoggle: () => { if (box.open) drawForm(); } }, h('summary', null, 'Try it'), form, output);
  context.onLeave(((stop) => () => clearInterval(stop))(setInterval(() => refresh().catch(() => {}), 1500)));
  return box;
}

export async function itemEditor(context, kind, id) {
  const { page } = context;
  const { one, title } = KINDS[kind];
  const [saved, options] = await Promise.all([id ? get(`/${kind}/${id}`) : null, choices(kind)]);
  const back = { href: `/library/${kind}`, label: title };
  const deleteButton = saved && button('Delete', { icon: 'trash', kind: 'text danger', onclick: async () => {
    if (!(await confirmBox({ title: `Delete “${saved.name}”?`, message: 'The file is removed from your workspace.', action: 'Delete', danger: true }))) return;
    await remove(`/${kind}/${id}`);
    toast('Deleted.');
    await go(`/library/${kind}`, { force: true });
  } });
  context.title(saved ? saved.name : `New ${one}`);
  if (saved?.broken) { redraw(page, [pageHead({ title: saved.name, back, lede: saved.broken }), h('p', null, 'It is in ', h('code', null, saved.folder)), h('div', { class: 'actions section' }, deleteButton)]); return; }
  const draft = saved ? structuredClone(saved) : blank(kind);
  let last = JSON.stringify(draft);
  const dirty = () => JSON.stringify(draft) !== last;
  const status = h('span', { class: 'state', role: 'status' });
  const changed = () => { status.textContent = dirty() ? 'Unsaved changes' : ''; };
  context.guard(dirty);
  const form = itemForm(kind, draft, options, changed);
  redraw(page, [
    pageHead({ title: saved ? saved.name : `New ${one}`, back, lede: saved?.usedBy.length ? h('span', null, 'Used in ', saved.usedBy.map((use, index) => [index > 0 && ', ', h('a', { href: use.kind === 'automations' ? `/automations/${use.id}` : `/library/${use.kind}/${use.id}` }, use.name)])) : saved ? undefined : KINDS[kind].about, actions: deleteButton }),
    form, tryPanel(context, kind, draft, dirty),
    h('div', { class: 'save-bar' }, status, button('Save', { icon: 'check', onclick: async () => {
      try {
        const next = saved ? await put(`/${kind}/${id}`, draft) : await post(`/${kind}`, draft);
        showErrors(form, {});
        last = JSON.stringify(draft);
        toast('Saved.');
        if (saved) changed(); else await go(`/library/${kind}/${next.id}`, { replace: true, force: true });
      } catch (error) { if (Object.keys(error.fields ?? {}).length) showErrors(form, error.fields); else throw error; }
    } })),
  ]);
}

export async function importView(context) {
  const { page } = context;
  let folder = '';
  const list = h('div', { 'aria-live': 'polite' });
  const chosen = new Set();
  const scan = async () => {
    const found = await post('/import/scan', { folder });
    chosen.clear();
    const fresh = found.filter((item) => !item.exists);
    redraw(list, section(found.length ? `Found ${found.length}` : 'Nothing found', null, found.length ? [
      h('div', { class: 'form' }, found.map((item) => check(`${item.name}${item.exists ? ' (already in your library)' : ''}`, `${item.kind === 'agents' ? 'Agent' : 'Skill'}. ${item.description.slice(0, 200)}`, false, (on) => { if (on) chosen.add(item.path); else chosen.delete(item.path); }, { disabled: item.exists }))),
      fresh.length > 0 && h('div', { class: 'actions field' }, button('Import chosen', { icon: 'download', onclick: async () => {
        if (!chosen.size) { toast('Choose at least one.', 'alert'); return; }
        const added = await post('/import', { folder, paths: [...chosen] });
        toast(`Imported ${plural(added.length, 'item')}.`);
        await go(`/library/${added.some((item) => item.kind === 'agents') ? 'agents' : 'skills'}`);
      } })),
    ] : h('p', { class: 'empty quiet' }, 'Agents are looked for in “agents” folders, and skills in “skills” folders, inside .github, .claude, .copilot and .agents.')));
  };
  const form = h('div', { class: 'form' }, field({ label: 'Project folder', name: 'folder', optional: true, control: input('', (value) => { folder = value; }, { placeholder: state.settings?.platform === 'win32' ? 'C:\\Projects\\my-project' : '~/projects/my-project', spellcheck: 'false' }), help: 'Leave empty to look in your personal Copilot CLI and Claude Code folders.' }),
    h('div', { class: 'actions field' }, button('Look for agents and skills', { kind: 'plain', onclick: async () => { try { showErrors(form, {}); await scan(); } catch (error) { if (error.fields?.folder) showErrors(form, error.fields); else throw error; } } })));
  redraw(page, [pageHead({ title: 'Import agents and skills', back: { href: '/library/agents', label: 'Library' }, lede: 'Copies them into your workspace. The originals stay as they are. Imported agents can only read files until you allow more.' }), form, list]);
  await scan();
}
