import { get, post, remove } from '../api.js';
import { copyText } from '../clipboard.js';
import { go } from '../app.js';
import { h, icon, redraw } from '../dom.js';
import { button, confirmBox, exact, HARNESS, lookOf, pageHead, plural, prose, section, stamp, ticking, toast, TRIGGERS, usageText, when } from '../ui.js';
import { cancelButton, handledButton } from './actions.js';
import { startAutomation } from './start.js';

const EVENT = { message: ['message', 'Said'], tool: ['tool', ''], tool_result: ['check', 'Got an answer'], tool_error: ['alert', 'Tool problem'], denied: ['alert', 'Not allowed'], blocked: ['minus', 'Blocked'], error: ['alert', 'Error'], info: ['clock', ''], output: ['script', 'Output'], error_output: ['alert', 'Error output'] };
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

const HINTS = [
  [/isn't installed|isn’t installed/i, () => ['Install it, then test it in Settings.', '/settings', 'Open Settings']],
  [/sign(ed)? ?in|log ?in|unauthori[sz]ed|authenticat|\b401\b/i, () => ['The sign-in may have expired. Sign in again in your terminal, then test it in Settings.', '/settings', 'Open Settings']],
  [/local model|doesn't have the model/i, (run) => ['Open the app that runs your models, such as LM Studio, start its server, then run this again. Or pick another model.', `/automations/${run.automation_id}/edit`, 'Edit automation']],
  [/model/i, () => ['Your account may not have this model. Pick another one in Settings, or on the agent or step if it has its own.', '/settings', 'Open Settings']],
  [/limit|quota|allowance|credit/i, (run) => ['Raise the limit, shorten what the agent has to do, or wait until your allowance resets.', `/automations/${run.automation_id}/edit`, 'Edit automation']],
  [/longer than|too long|time limit|timed out|did not finish/i, (run) => ['Give this step more minutes, or split the work into two steps.', `/automations/${run.automation_id}/edit`, 'Edit automation']],
  [/password|smtp|mail/i, () => ['Check the email connection and test it.', '/connections', 'Open Connections']],
  [/no longer exists|is needed|marked as not working/i, (run) => ['Something this automation depends on is missing.', `/automations/${run.automation_id}/edit`, 'Edit automation']],
];
function hint(message, run) {
  const found = HINTS.find(([pattern]) => pattern.test(message))?.[1](run);
  if (!found || (run.tryout && found[1].startsWith('/automations'))) return null;
  return h('div', null, h('p', null, found[0]), run.automationExists || !found[1].startsWith('/automations') ? h('p', null, h('a', { href: found[1] }, found[2])) : null);
}

export function eventItem(event) {
  const [name, label] = EVENT[event.type] ?? EVENT.info;
  const bad = ['error', 'tool_error', 'error_output'].includes(event.type);
  let text = event.text ?? '';
  if (event.type === 'message') {
    text = text.replace(/```outcome[\s\S]*?(```|$)/g, '').trim();
    if (!text) return null;
  }
  const heading = event.title || label;
  const long = text.length > 420 || text.split('\n').length > 8;
  const body = event.type === 'message' ? prose(text) : text && (long && event.type !== 'output' && !bad ? h('details', { 'data-key': `event-${event.id}` }, h('summary', null, 'Show details'), h('pre', null, text)) : h('pre', { tabindex: long && '0' }, text));
  return h('li', { class: event.type === 'denied' ? 'denied' : bad ? 'bad' : '' }, h('time', { datetime: event.at, title: exact(event.at) }, time.format(new Date(event.at))),
    h('div', null, heading && event.type !== 'message' && h('div', { class: 'what' }, icon(name), heading), body));
}

const VERDICTS = { approved: ['Approved', 'check', 'good'], changes: ['Changes needed', 'edit', 'look'], unclear: ['No clear answer', 'alert', 'look'], skipped: ['Review skipped', 'skip', 'wait'], failed: ['The work failed', 'cross', 'bad'], stopped: ['Stopped', 'stop', 'wait'] };
const TESTS = { passed: ['Tests passed', 'check', 'good'], failed: ['Tests failed', 'cross', 'look'], unclear: ['No clear test result', 'alert', 'look'], broken: ['The tester failed', 'cross', 'bad'], skipped: ['Testing skipped', 'skip', 'wait'] };
const testText = ({ test }) => test && `${TESTS[test.result][0]}${test.total ? `, ${test.passed} of ${test.total}` : ''}`;
const verdictOf = (round, live) => VERDICTS[round.verdict] ?? (live ? ['In progress', 'spinner', 'live'] : VERDICTS.stopped);
const checksText = ({ checklist }) => checklist && `${checklist.passed} of ${checklist.total} checks passed`;
const changesText = ({ files, added, removed }) => (files ? `${plural(files, 'file')} changed, ${added} added, ${removed} removed` : 'No files changed');
const branchCommand = (copy) => `git diff ${copy.base.slice(0, 10)}...${copy.branch}`;

const size = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

const diffLines = (text) => text.split('\n').map((line) => h('span', { class: `line ${/^(diff|\+\+\+|---) /.test(line) ? 'file' : line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : ''}` }, `${line}\n`));

/** Opens a text file in place. Files are shown as text only, whatever they contain. */
function lazyText(label, path, key, { diff = false } = {}) {
  const box = h('div');
  return h('details', { 'data-key': key, ontoggle: async (event) => {
    if (!event.target.open || box.childElementCount) return;
    try {
      const { text, cut } = await get(path);
      box.replaceChildren(cut ? h('p', { class: 'small quiet' }, `Only the ${diff ? 'start' : 'end'} is shown. Download the file for all of it.`) : '', h('pre', { class: 'block', tabindex: '0' }, diff ? diffLines(text) : text || '(empty)'));
    } catch (error) { box.replaceChildren(h('p', null, error.message)); }
  } }, h('summary', null, label), box);
}

export async function runView(context, id) {
  const { page } = context;
  const events = [];
  let chosen = context.query.has('step') ? Number(context.query.get('step')) : null;
  let follow = true;
  let run;
  let log;
  let current = -1;
  const head = h('div');
  const side = h('div', { class: 'run-steps' });
  const body = h('div');
  const foot = h('div');
  let settled = false;

  const pickedStep = () => {
    const { steps } = run;
    // A failed try inside a repeat is only worth opening first when it ended the run.
    return steps.find((step) => step.idx === chosen) ?? steps.find((step) => step.status === 'running') ?? steps.find((step) => step.status === 'failed' && (!step.round || run.status === 'failed'))
      ?? steps.findLast((step) => step.status === 'succeeded') ?? steps[0];
  };

  const drawHead = () => {
    const live = ['running', 'queued'].includes(run.status);
    redraw(head, [
      pageHead({
        title: run.automation_name, back: run.tryout ? { href: '/library/agents', label: 'Library' } : run.automationExists ? { href: `/automations/${run.automation_id}`, label: run.automation_name } : { href: '/runs', label: 'Runs' },
        lede: h('span', { class: 'actions' }, stamp(run), h('span', { title: exact(run.created_at) }, when(run.created_at)), ticking(run), h('span', null, TRIGGERS[run.trigger]), usageText(run.usage) && h('span', null, usageText(run.usage))),
        actions: [live && cancelButton(run, ''), !live && run.continueFrom && button(`Continue from step ${run.continueFrom.position + 1}`, { icon: 'play', kind: 'plain', onclick: async () => {
          const { runId } = await post(`/runs/${id}/continue`);
          await go(`/runs/${runId}`);
        } }), !live && (run.automationExists || run.tryout) && button('Run again', { icon: 'refresh', kind: 'plain', onclick: async () => {
          if (run.given && run.automationExists) { await startAutomation({ id: run.automation_id, ask: run.ask }, { given: run.given }); return; }
          const { runId } = await post(`/runs/${id}/again`);
          await go(`/runs/${runId}`);
        } }), !live && run.result && button('Copy result', { icon: 'copy', kind: 'plain', onclick: async () => {
          if (await copyText(run.result)) toast('Copied');
          else toast('Your browser didn’t allow copying. You can select the text on this page and copy it yourself.', 'alert');
        } }), run.outcome === 'review' && !run.handled_at && handledButton(id, 'Mark as reviewed')],
      }),
      run.error && h('div', { class: 'notice error', role: 'alert' }, h('div', null, h('p', null, h('b', null, run.status === 'failed' ? 'This run failed. ' : ''), run.error), hint(run.error, run))),
      !run.error && run.outcome === 'review' && !run.handled_at && h('div', { class: 'notice' }, h('div', null, h('b', null, 'A person needs to look at this. '), run.summary)),
      !run.error && run.outcome !== 'review' && run.summary && h('p', { class: 'lede' }, run.summary),
      run.continued && h('p', { class: 'small quiet' }, 'Continued from ', h('a', { href: `/runs/${run.continued}` }, 'an earlier run'), '. The steps that had already finished were not run again.'),
      run.given && givenPanel(),
      run.copy && copyPanel(),
      run.setup && setupLine(),
      run.status === 'queued' && h('p', { class: 'quiet' }, 'Waiting for the earlier run to finish.'),
    ]);
  };

  const givenPanel = () => {
    const { folder, requirements } = run.given;
    return h('div', { class: 'branch' }, folder && h('p', null, h('b', null, 'Project '), h('code', null, folder)),
      requirements && h('details', { 'data-key': 'requirements' }, h('summary', null, 'What you asked for'), h('div', { class: 'given' }, requirements)));
  };

  const setupLine = () => {
    const { setup } = run;
    const used = [...setup.instructions, ...setup.skills.map((name) => `${name} skill`), ...setup.agents.map((name) => `${name} agent`), ...(setup.approved ? [...setup.servers.map((name) => `${name} tools`), ...setup.hooks] : [])];
    const left = setup.approved ? [] : [...setup.servers.map((name) => `${name} tools`), ...setup.hooks];
    return h('div', { class: 'small quiet' }, used.length > 0 && h('p', null, `Project setup used: ${used.join(', ')}`),
      left.length > 0 && h('p', null, `Left out until you allow it: ${left.join(', ')}. You can allow it ${run.given?.folder ? 'when you start the next run' : 'in the automation’s options'}.`));
  };

  const copyPanel = () => {
    const { copy } = run;
    if (copy.removed) return h('p', { class: 'quiet small' }, 'No files were changed, so no branch was kept.');
    if (copy.problem) return h('div', { class: 'notice error' }, h('div', null, copy.problem));
    if (copy.open) return h('p', { class: 'quiet small' }, 'Working on the branch ', h('code', null, copy.branch), '. Your own files stay as they are.');
    return h('div', { class: 'branch' },
      h('p', null, h('b', null, copy.changes ? changesText(copy.changes) : 'Changes'), ' on the branch ', h('code', null, copy.branch)),
      copy.pull && h('p', null, h('a', { href: copy.pull.url, target: '_blank', rel: 'noopener' }, `Open the ${copy.pull.draft ? 'draft ' : ''}pull request on GitHub`), ` (${copy.pull.url.split('/').slice(-4).join('/').replace('/pull/', ' #')})`),
      h('p', { class: 'small quiet' }, copy.pull ? 'Nothing was merged. The project is ' : copy.pushed ? 'The branch was pushed, but no pull request was opened. Nothing was merged. The project is ' : 'Nothing was merged or pushed. The project is ', h('code', null, copy.repo)),
      h('div', { class: 'actions' }, button('Copy the command to see it in Git', { icon: 'copy', kind: 'text', onclick: async () => { await navigator.clipboard.writeText(branchCommand(copy)); toast('Copied. Paste it in a terminal in the project folder.'); } }),
        copy.hasDiff && h('a', { class: 'btn text', href: `/api/runs/${id}/changes?download=1`, download: true }, icon('download'), 'Download all changes')),
      copy.hasDiff && lazyText('Show all changes', `/runs/${id}/changes`, 'all-changes', { diff: true }));
  };

  const pickItem = (step, picked) => {
    const [label, name, look] = step.reviews && step.status === 'succeeded' ? verdictOf(roundOf(step)) : step.tests && step.status === 'succeeded' ? TESTS[roundOf(step).test?.result] ?? lookOf(step) : lookOf(step);
    return h('li', null, h('span', { class: `knot ${look}` }, icon(name)), h('button', { type: 'button', class: 'pick', 'data-key': `pick-${step.idx}`, 'aria-current': step === picked && 'step', onclick: () => { chosen = step.idx; follow = true; draw(); } }, h('b', null, step.name), h('span', null, label, step.started_at && ', ', ticking(step))));
  };
  const roundOf = (step) => run.loops?.find((loop) => loop.position === step.position)?.rounds.find((round) => round.round === step.round) ?? {};

  const drawSide = () => {
    const picked = pickedStep();
    const items = [];
    const rounds = new Map();
    for (const step of run.steps) {
      if (!step.round) { items.push(pickItem(step, picked)); continue; }
      const key = `${step.position}-${step.round}`;
      if (!rounds.has(key)) {
        const list = h('ol', { class: 'thread', 'aria-label': `Round ${step.round}` });
        rounds.set(key, list);
        const round = roundOf(step);
        const [label, name, look] = verdictOf(round, run.status === 'running');
        const open = (step.position === picked?.position && step.round === picked.round) || (run.status === 'running' && !round.verdict);
        items.push(h('li', { class: 'round' }, h('span', { class: `knot ${look}` }, icon(name)), h('details', { 'data-key': `round-${key}`, open }, h('summary', null, h('span', null, h('b', null, `Round ${step.round} of ${step.rounds}`), h('span', null, [label, testText(round)?.replace(/^\w/, (letter) => letter.toLowerCase()) ?? checksText(round)].filter(Boolean).join(', ')))), list)));
      }
      rounds.get(key).append(pickItem(step, picked));
    }
    redraw(side, h('ol', { class: 'thread', 'aria-label': 'Steps' }, items));
  };

  const roundPanel = (step) => {
    const round = roundOf(step);
    const [label, name, look] = verdictOf(round, run.status === 'running');
    const path = `/runs/${id}/changes?round=${step.round}`;
    return h('div', { class: 'round-panel' },
      h('p', { class: 'actions' }, h('b', null, `Round ${step.round} of ${step.rounds}`), h('span', { class: `stamp ${look}` }, icon(name), label), checksText(round) && h('span', { class: 'small' }, checksText(round)), round.changes && h('span', { class: 'small quiet' }, changesText(round.changes))),
      round.test && !step.reviews && h('p', null, h('b', null, `${testText(round)}. `), round.test.summary),
      round.summary && !step.reviews && h('p', null, h('b', null, 'The reviewer said: '), round.summary),
      round.changes?.files > 0 && h('div', null, lazyText('Show what changed in this round', path, `changes-${step.round}`, { diff: true }), h('a', { class: 'small', href: `/api${path}&download=1`, download: true }, 'Download')),
      round.testChanges?.files > 0 && h('div', null, lazyText(`Show what the tester added (${changesText(round.testChanges)})`, `${path}&part=tests`, `test-changes-${step.round}`, { diff: true }), h('a', { class: 'small', href: `/api${path}&part=tests&download=1`, download: true }, 'Download', h('span', { class: 'sr' }, ' the tester’s changes'))));
  };

  const isNearEnd = (box) => box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  const drawBody = () => {
    const step = pickedStep();
    if (!step) { redraw(body, h('p', { class: 'quiet' }, 'No steps ran.')); return; }
    const live = step.status === 'running';
    const mine = events.filter((event) => event.step_idx === step.idx || (event.step_idx === null && step === run.steps[0]));
    const items = mine.map(eventItem).filter(Boolean);
    log = h('ol', { class: `log ${live ? 'live-box' : ''}`, tabindex: live && '0', 'aria-label': 'Activity', onscroll: () => { if (live) follow = isNearEnd(log); } }, items);
    const report = step.files.find((file) => file.name === 'result.md');
    const reader = h('div', null, report && h('p', { class: 'quiet' }, 'Loading…'));
    if (report) get(`/runs/${id}/files/${step.idx}?name=result.md`).then(({ text }) => reader.replaceChildren(h('div', { class: 'sheet' }, prose(text))), (error) => reader.replaceChildren(error.message));
    const facts = [step.harness && HARNESS[step.harness], step.usage?.model || step.model, usageText(step.usage), step.attempts > 1 && `${step.attempts} attempts`].filter(Boolean);
    redraw(body, [
      h('div', { class: 'section-head page-head' }, h('div', null, h('h2', null, step.name), facts.length > 0 && h('p', { class: 'quiet small' }, facts.join(', '))),
        ['running', 'pending'].includes(step.status) && ['running', 'queued'].includes(run.status) && button('Skip step', { icon: 'skip', kind: 'plain', onclick: async () => {
          if (!(await confirmBox({ title: `Skip “${step.name}”?`, message: step.reviews ? 'This round won’t count as approved. The work goes around again if there are rounds left.' : step.tests ? 'The reviewer still checks this round, and can approve it without a test.' : step.round ? 'The reviewer still checks this round.' : 'The run carries on with the next step. Later steps won’t get anything from this one.', action: 'Skip step' }))) return;
          await post(`/runs/${id}/skip-step`, { index: step.idx });
          toast('Skipping the step.');
        } })),
      step.round && roundPanel(step),
      step.error && !run.error?.includes(step.error) && h('div', { class: 'notice error' }, h('div', null, h('p', null, step.error), hint(step.error, run))),
      step.status === 'skipped' && h('p', { class: 'quiet' }, step.summary || 'This step was skipped.'),
      step.status === 'not_run' && h('p', { class: 'quiet' }, 'The run ended before this step.'),
      step.status === 'pending' && h('p', { class: 'quiet' }, 'This step hasn’t started.'),
      report && section('Result', h('a', { href: `/api/runs/${id}/files/${step.idx}?name=result.md&download=1`, download: true }, 'Download'), reader),
      Object.keys(step.metrics ?? {}).length > 0 && h('dl', { class: 'figures' }, Object.entries(step.metrics).map(([name, value]) => h('div', null, h('dt', null, name.replace(/_/g, ' ')), h('dd', null, String(value))))),
      (items.length > 0 || live) && section('Activity', live ? h('span', { class: 'small quiet' }, 'Updates as it happens') : null, items.length ? log : h('p', { class: 'loading' }, 'Waiting for the first message…')),
      step.files.length > (report ? 1 : 0) && section('Files', null, h('ul', { class: 'rows' }, step.files.filter((file) => file !== report).map((file) => {
        const path = `/runs/${id}/files/${step.idx}?name=${encodeURIComponent(file.name)}`;
        return h('li', { class: 'row' }, h('div', null, lazyText(`${file.name}, ${size(file.size)}`, path, `file-${file.name}`)), h('a', { class: 'btn plain', href: `/api${path}&download=1`, download: true }, icon('download'), 'Download', h('span', { class: 'sr' }, file.name)));
      }))),
      (step.prompt || step.hasLog) && section('Details', step.hasLog && h('a', { href: `/api/runs/${id}/log/${step.idx}?download=1`, download: true }, 'Download log'),
        step.prompt && h('details', { 'data-key': 'prompt' }, h('summary', null, 'What the agent was asked'), h('pre', { class: 'block' }, step.prompt)),
        step.hasLog && !live && lazyText('Full log', `/runs/${id}/log/${step.idx}`, `log-${step.idx}`)),
    ]);
    if (live && follow) log.scrollTop = log.scrollHeight;
    current = step.idx;
  };

  const drawFoot = () => redraw(foot, h('div', { class: 'section' }, h('p', { class: 'small quiet' }, 'Files for this run are in ', h('code', null, run.folder)), h('div', { class: 'actions' }, !['running', 'queued'].includes(run.status) && button('Delete this run', { icon: 'trash', kind: 'text danger', onclick: async () => {
    if (!(await confirmBox({ title: 'Delete this run?', message: 'Its log, results and files are removed from this computer.', action: 'Delete', danger: true }))) return;
    await remove(`/runs/${id}`);
    await go(run.automationExists ? `/automations/${run.automation_id}` : '/runs', { replace: true });
  } }))));

  function draw(fresh = []) {
    if (!settled) { page.replaceChildren(head, h('div', { class: 'run-grid section' }, side, body), foot); settled = true; }
    context.title(run.automation_name);
    drawHead(); drawSide();
    const step = pickedStep();
    // While a step runs, new lines are added to the end instead of drawing everything again.
    if (fresh.length && step?.status === 'running' && step.idx === current && log?.isConnected) {
      log.append(...fresh.filter((event) => event.step_idx === step.idx).map(eventItem).filter(Boolean));
      if (follow) log.scrollTop = log.scrollHeight;
    } else drawBody();
    drawFoot();
  }

  await context.live(async () => {
    const fresh = [];
    let batch;
    do { batch = await get(`/runs/${id}/events?after=${(fresh.at(-1) ?? events.at(-1))?.id ?? 0}`); fresh.push(...batch); } while (batch.length === 2000);
    events.push(...fresh);
    const next = await get(`/runs/${id}`);
    return { run: next, fresh: fresh.map((event) => event.id) };
  }, (data) => { run = data.run; const ids = new Set(data.fresh); draw(events.filter((event) => ids.has(event.id))); });
}
