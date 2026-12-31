import { get, post } from '../api.js';
import { go } from '../app.js';
import { h, icon, redraw } from '../dom.js';
import { area, button, confirmBox, field, input, plural, showErrors, suggest, toast, uid } from '../ui.js';

const names = (list) => list.join(', ');

/**
 * What a project brings for agents, and whether its programs may start. `look` reads the folder again.
 * `onfound` gets what was found, so a form can offer a setup command.
 */
export function setupPanel({ projectSetup = true, onfound } = {}) {
  const box = h('div', { class: 'project-setup', role: 'status' });
  let asked = 0;
  let shown = null;

  const draw = (found, folder, separateCopy) => {
    const approve = (approved) => async () => {
      try { draw(await post('/project/approve', { folder, separateCopy, fingerprint: found.fingerprint, approved }), folder, separateCopy); } catch (error) {
        toast(error.message, 'alert');
        shown = null;
        await look(folder, separateCopy);
      }
      box.querySelector('button')?.focus();
    };
    const text = [['Instructions', found.instructions], ['Skills', found.skills], ['Agents', found.agents]].filter(([, list]) => list.length);
    const programs = [...found.servers.map(({ name, runs }) => [`Tool server ${name}`, [runs]]), ...found.hooks.map(({ file, commands }) => [file, commands])];
    redraw(box, [
      found.uncommitted > 0 && h('p', { class: 'actions small' }, icon('alert'), h('span', null, `${plural(found.uncommitted, 'change')} in this project ${found.uncommitted === 1 ? 'isn’t' : 'aren’t'} committed, so the agents won’t see ${found.uncommitted === 1 ? 'it' : 'them'}. Commit first if they matter.`)),
      projectSetup && (text.length || programs.length ? h('p', null, h('b', null, 'The project’s own setup')) : h('p', { class: 'quiet small' }, 'This project has no agent setup of its own, such as AGENTS.md or skills.')),
      projectSetup && text.length > 0 && h('dl', { class: 'small' }, text.map(([label, list]) => h('div', null, h('dt', null, label), h('dd', null, names(list))))),
      projectSetup && programs.length > 0 && h('div', { class: 'programs' },
        h('p', null, found.approved ? 'You allow the project to start these programs. If they change, you’re asked again.' : 'The project can also start these programs on this computer, as you. They stay off unless you allow them.'),
        h('dl', { class: 'small' }, programs.map(([label, commands]) => h('div', null, h('dt', null, label), h('dd', null, commands.length ? commands.map((command) => h('code', null, command)) : 'Settings that can’t be shown as commands')))),
        h('div', { class: 'actions' }, button(found.approved ? 'Stop allowing' : 'Allow these programs', { icon: found.approved ? 'cross' : 'check', kind: 'plain', key: 'approve', onclick: approve(!found.approved) }), found.approved && h('span', { class: 'stamp good' }, icon('check'), 'Allowed'))),
    ]);
  };

  async function look(folder, separateCopy) {
    const key = `${folder}\n${separateCopy}`;
    if (key === shown) return;
    shown = key;
    const turn = ++asked;
    if (!folder.trim()) { box.replaceChildren(); return; }
    redraw(box, h('p', { class: 'quiet small' }, 'Looking at the project…'));
    let found;
    try { found = await get(`/project?folder=${encodeURIComponent(folder)}&separateCopy=${separateCopy ? 1 : 0}`); } catch (error) { found = { problem: error.message }; }
    if (turn !== asked) return;
    if (found.problem) { redraw(box, h('p', { class: 'error' }, icon('alert'), found.problem)); return; }
    onfound?.(found);
    draw(found, folder, separateCopy);
  }
  return { box, look, use: (on) => { projectSetup = on; shown = null; } };
}

/** Asks for what the automation needs before it starts. Resolves to the new run's id, or null when the user goes back. */
async function startForm(id, given) {
  const { name, ask, separateCopy, projectSetup, recent } = await get(`/automations/${id}/start`);
  return new Promise((resolve) => {
    const draft = { folder: '', requirements: '', setupCommand: '', ...given };
    let edited = Boolean(given);
    let runId = null;
    let timer;
    const setup = input(draft.setupCommand, (value) => { draft.setupCommand = value; edited = true; }, { spellcheck: 'false', placeholder: 'npm ci' });
    const panel = setupPanel({ projectSetup, onfound: (found) => {
      if (edited) return;
      draft.setupCommand = recent.find((entry) => entry.folder === draft.folder)?.setupCommand || found.setupCommand;
      setup.value = draft.setupCommand;
    } });
    const look = () => panel.look(draft.folder, separateCopy);
    const { control: folder, list } = suggest(draft.folder, recent.map((entry) => entry.folder), (value) => { draft.folder = value; clearTimeout(timer); timer = setTimeout(look, 500); }, { placeholder: '/Users/you/projects/my-app', onchange: look });
    const heading = uid('dialog');
    const start = async () => {
      try { ({ runId } = await post(`/automations/${id}/run`, draft)); box.close(); } catch (error) {
        if (error.runId) { toast(error.message, 'alert', { href: `/runs/${error.runId}`, label: 'See that run' }); return; }
        const known = ['folder', 'requirements'].some((key) => error.fields?.[key]);
        if (!known) throw error;
        showErrors(form, error.fields);
      }
    };
    // A message goes away once its field is being filled in.
    const settle = ({ target }) => { target.removeAttribute('aria-invalid'); target.removeAttribute('aria-errormessage'); target.closest('.field')?.querySelector('.field-error')?.remove(); };
    const form = h('div', { class: 'form', oninput: settle },
      ask.folder && field({ label: 'Project folder', name: 'folder', control: folder, help: separateCopy ? 'The full path of a Git project on this computer. The work happens in a separate copy on a new branch.' : 'The full path of a folder on this computer. The agents work in it directly.' }),
      ask.folder && list,
      ask.folder && panel.box,
      ask.requirements && field({ label: 'What should be built?', name: 'requirements', control: area(draft.requirements, (value) => { draft.requirements = value; }, { class: 'long' }), help: 'Describe each feature and how you will know it works. If you have a longer document, put it in the project and name the file here.' }),
      ask.folder && separateCopy && field({ label: 'Set up the copy with', optional: true, control: setup, help: 'A new copy has no installed packages. This command runs in it first, as you.' }));
    const before = draft.requirements;
    const close = async () => { if (draft.requirements === before || await confirmBox({ title: 'Close without starting?', message: 'What you wrote here will be lost.', action: 'Close' })) box.close(); };
    const box = h('dialog', { class: 'wide', 'aria-labelledby': heading, oncancel: (event) => { if (event.target === box) { event.preventDefault(); close(); } }, onclose: () => { clearTimeout(timer); box.remove(); resolve(runId); } }, h('h2', { id: heading }, `Start ${name}`), form,
      h('div', { class: 'save-bar' }, button('Go back', { kind: 'plain', onclick: close }), button('Start', { icon: 'play', onclick: start })));
    document.body.append(box);
    box.showModal();
    if (draft.folder) look();
  });
}

/** Starts an automation, after asking for details when it needs them. `given` fills in the form. */
export async function startAutomation({ id, ask }, { given, force } = {}) {
  let runId;
  if (ask?.folder || ask?.requirements) runId = await startForm(id, given);
  else {
    try { ({ runId } = await post(`/automations/${id}/run`)); } catch (error) {
      if (!error.runId) throw error;
      toast(error.message, 'alert', { href: `/runs/${error.runId}`, label: 'See that run' });
    }
  }
  if (runId) await go(`/runs/${runId}`, { force });
  return Boolean(runId);
}
