import fs from 'node:fs';
import path from 'node:path';
import { update } from '../core/db.js';
import { writeFileAtomic } from '../core/paths.js';
import { stepName } from '../core/definitions.js';
import { diffFile, saveCopy, tidyCopy, writeDiff } from './worktree.js';

const VERDICTS = { approved: 'approved', changes: 'changes needed', unclear: 'no clear verdict', skipped: 'review skipped' };
const TESTS = { passed: 'tests passed', failed: 'tests failed', unclear: 'no clear test result', broken: 'the tester could not finish', skipped: 'testing skipped' };
const HISTORY_KEEP = 10;

export const changeText = ({ files, added, removed }) => `${files} ${files === 1 ? 'file' : 'files'} changed, ${added} ${added === 1 ? 'line' : 'lines'} added, ${removed} removed`;

/** One plain sentence about how a repeat ended. */
export function endingText({ ended, rounds }) {
  const count = `${rounds.length} ${rounds.length === 1 ? 'round' : 'rounds'}`;
  return {
    approved: `Approved after ${count}.`,
    max: `Not approved after ${count}, which was the most allowed.`,
    stuck: `Stopped after ${count}, because the last two rounds changed nothing.`,
    failures: `Stopped after ${count}, because the work failed twice in a row.`,
    limit: `Stopped in round ${rounds.length || 1}, because the spending limit was reached.`,
    time: `Stopped in round ${rounds.length || 1}, because the run reached its time limit.`,
  }[ended] ?? `Stopped in round ${rounds.length || 1}.`;
}

/**
 * Repeats the inner steps until the last one approves. `runSlot` runs one step and says how it went.
 * Returns { loop, input, text, error }.
 */
export async function runRepeat({ runId, step, slots, plan, definition, copy, control, runSlot, loops, addEvent }) {
  const loop = { position: slots[0].position, name: stepName(step), max: step.max, rounds: [], ended: null };
  loops.push(loop);
  const save = () => update('runs', { id: runId }, { loops });
  const finish = (ended, rest = {}) => {
    loop.ended = ended;
    loop.reason = endingText(loop);
    save();
    addEvent(null)({ type: 'info', text: loop.reason });
    return { loop, ...rest };
  };
  const planNote = { title: 'The plan', text: plan.text, dir: plan.dir, trusted: true };
  const reviewer = step.steps.at(-1);
  let feedback = null;
  let failures = 0;
  let still = 0;
  let lastWork = null;
  let last = { dir: plan.dir, text: '' };
  let review = null;
  let tested = null;

  const outcome = (ended) => finish(ended, {
    text: [review?.text, !review && last.text].filter(Boolean).join('\n\n'),
    input: {
      dir: review?.dir ?? last.dir, text: '',
      notes: [planNote, ...(plan.notes ?? []), { title: 'The last report from the work', text: last.text, dir: last.dir }, ...(tested ? [{ title: 'The last test report', ...tested }] : []), { title: 'The last review', text: review?.text ?? '' }],
      about: [`The work was repeated until a reviewer approved it. How it ended: ${endingText({ ...loop, ended })}\n${loop.rounds.map(describeRound).join('\n')}`],
    },
  });

  for (let round = 1; round <= step.max; round++) {
    const places = slots.filter((slot) => slot.round === round);
    const record = { round, verdict: null };
    const tester = places.find((slot) => slot.tests);
    const where = `This is round ${round} of at most ${step.max}. In each round the work is done${tester ? ', tested by someone else' : ''} and then reviewed, until the reviewer approves it.`;
    loop.rounds.push(record);
    save();

    tested = null;
    const reports = [];
    let failed = false;
    let previous = null;
    for (const slot of places.slice(0, -1).filter((place) => !place.tests)) {
      const notes = [planNote, ...(plan.notes ?? [])];
      if (feedback) notes.push({ title: 'What the reviewer said about the last round', ...feedback, trusted: true });
      const about = [where];
      if (feedback) about.push('Fix what the reviewer listed first. Keep what already works.');
      about.push(`${tester ? 'A separate tester and the reviewer' : 'The reviewer'} will check the work itself, not only your report. Say honestly what you did, what you ran, and what doesn’t work yet.`);
      const result = await runSlot(slot, { ...(previous ?? { dir: plan.dir, text: '' }), notes, about });
      const name = stepName(slot.step, definition.items);
      if (result.status === 'ended') { loop.rounds.at(-1).verdict = 'stopped'; return finish(control.ended === 'run-timeout' ? 'time' : 'cancelled'); }
      if (result.status === 'limit') { record.verdict = 'stopped'; await keep(record, round); return outcome('limit'); }
      if (result.setup) { record.verdict = 'stopped'; return finish('error', { error: result.error }); }
      if (result.status === 'skipped') { reports.push(`## ${name}\n\nThe user skipped this step.`); continue; }
      if (result.status === 'failed') { failed = true; reports.push(`## ${name}\n\nThis step failed: ${result.error}`); break; }
      previous = { dir: result.dir, text: result.text };
      reports.push(`## ${name}\n\n${result.text || 'It gave no report.'}`);
    }

    const report = reports.join('\n\n');
    last = { dir: previous?.dir ?? last.dir, text: report };
    const changes = await keep(record, round);
    failures = failed ? failures + 1 : 0;
    record.failed = failed || undefined;
    save();
    if (failures === 2) { record.verdict = 'failed'; return outcome('failures'); }

    const workNotes = [planNote, ...(plan.notes ?? []), { title: 'The report from this round', text: report, dir: previous?.dir }];
    if (copy) workNotes.push(changeNote('The changes made in this round', changes, diffFile(runId, round)));

    if (tester && !failed) {
      const testNotes = [...workNotes];
      if (feedback) testNotes.push({ title: 'What the last review asked for', ...feedback });
      const result = await runSlot(tester, {
        dir: null, text: '', notes: testNotes, closing: 'test',
        about: [
          where, 'You are the independent tester. Someone else did the work. Their report only tells you where to look, it proves nothing: run every check yourself, against the plan.',
          `You may add or correct tests. Don’t change the product itself, report what is wrong with it instead. ${copy ? `Everything done so far, in all rounds, is shown by: git diff ${copy.base}` : ''}`.trim(),
        ],
      });
      if (result.status === 'ended') { record.verdict = 'stopped'; return finish(control.ended === 'run-timeout' ? 'time' : 'cancelled'); }
      const checks = result.status === 'succeeded' ? result.checklist : undefined;
      record.test = { result: { skipped: 'skipped', succeeded: result.test ?? 'unclear' }[result.status] ?? 'broken', ...(checks ?? {}), summary: result.status === 'succeeded' ? result.summary : result.error };
      const text = { skipped: 'The user skipped the tests for this round.', succeeded: result.text || 'The tester gave no report.' }[result.status] ?? `The tester could not finish: ${result.error}`;
      tested = { text, dir: result.dir };
      await keep(record, round, true);
      save();
      if (result.status === 'limit') { record.verdict = 'stopped'; return outcome('limit'); }
      if (result.setup) { record.verdict = 'stopped'; return finish('error', { error: result.error }); }
    }
    const testsPass = !tester || ['passed', 'skipped'].includes(record.test?.result);
    still = (copy ? !changes && !record.testChanges?.files : report === lastWork) ? still + 1 : 0;
    lastWork = report;

    const slot = places.at(-1);
    const notes = [...workNotes];
    if (tested) {
      notes.push({ title: 'The test report from this round', ...tested });
      if (copy) notes.push(changeNote('The changes the tester made', record.testChanges, diffFile(runId, round, true)));
    }
    if (feedback) notes.push({ title: 'What the last review asked for', ...feedback });
    const about = [
      where, 'You are the reviewer, and you decide whether the work is approved. Check it yourself instead of trusting the report. Judge it against the plan, not against new wishes.',
      `Don’t change the work. ${copy ? `Any changes you make are thrown away. Everything done so far, in all rounds, is shown by: git diff ${copy.base}` : 'Only say what has to change.'}`,
    ];
    if (tester) {
      about.push(tested ? 'An independent tester checked this round. Compare the test report with the plan and with the developer’s report, and look into anything that doesn’t fit together. The tester may change tests, not the product: ask for any other change by the tester to be undone, and don’t accept tests that were weakened to pass.' : 'The work failed in this round, so nothing was tested.');
      if (!testsPass) about.push('The tests did not pass in this round, so an approval would not count. Say exactly what has to be fixed.');
    }
    if (loop.rounds.length > 1) about.push(`Earlier rounds:\n${loop.rounds.slice(0, -1).map(describeRound).join('\n')}`);
    const result = await runSlot(slot, { dir: null, text: '', notes, about, closing: 'verdict' }, { retry: reviewer.onFailure === 'retry' ? undefined : 1 });
    if (copy) await tidyCopy(copy);
    if (result.status === 'ended') { record.verdict = 'stopped'; return finish(control.ended === 'run-timeout' ? 'time' : 'cancelled'); }
    if (result.status === 'limit') { record.verdict = 'stopped'; return outcome('limit'); }
    if (result.status === 'failed') { record.verdict = 'stopped'; return finish('error', { error: result.error }); }
    if (result.status === 'skipped') {
      Object.assign(record, { verdict: 'skipped', summary: 'You skipped this review.' });
      feedback = { text: 'The user skipped the review. Check the work against the plan yourself and finish what is missing.' };
    } else {
      const overruled = result.verdict === 'approved' && !testsPass;
      const because = overruled ? `The reviewer approved, but that doesn’t count because ${record.test ? `of this: ${TESTS[record.test.result]}` : 'nothing was tested'}.` : result.verdict === 'unclear' ? 'The reviewer approved without counting the checks, so this doesn’t count as approval.' : '';
      Object.assign(record, { verdict: overruled ? 'changes' : result.verdict ?? 'unclear', summary: [because, result.summary || (result.verdict ? '' : 'The reviewer gave no clear verdict, so this doesn’t count as approval.')].filter(Boolean).join(' '), checklist: result.checklist });
      review = { text: result.text, dir: result.dir };
      feedback = { text: [because, result.text || result.summary || 'The reviewer gave no details. Check the work against the plan yourself.'].filter(Boolean).join('\n\n'), dir: result.dir };
      if (tested && !testsPass) feedback.text += `\n\n## What the tester found\n\n${tested.text}`;
    }
    save();
    if (record.verdict === 'approved') return outcome('approved');
    if (still === 2) return outcome('stuck');
  }
  return outcome('max');

  /** Saves this round's changes on the branch and writes the list of changes next to the run. */
  async function keep(record, round, tests = false) {
    if (!copy) return null;
    const [counted, saved] = tests ? ['testChanges', 'testCommit'] : ['changes', 'commit'];
    const changes = await saveCopy(copy, `${loop.name}: round ${round}${tests ? ', tests' : ''}`);
    if (!changes) { record[counted] = { files: 0, added: 0, removed: 0 }; return null; }
    const { before, after, commit, ...counts } = changes;
    await writeDiff(copy, before, after, diffFile(runId, round, tests));
    Object.assign(record, { [counted]: counts, [saved]: commit });
    return counts;
  }
}

const changeNote = (title, changes, file) => (changes?.files
  ? { title, text: `${changeText(changes)}\n\n${fs.readFileSync(file, 'utf8')}`, dir: path.dirname(file) }
  : { title, text: 'No files were changed.' });

const describeRound = ({ round, verdict, summary, checklist, changes, test }) => [
  `- Round ${round}: ${VERDICTS[verdict] ?? verdict ?? 'not finished'}`, checklist && `${checklist.passed} of ${checklist.total} checks passed`, changes && changeText(changes),
  test && `${TESTS[test.result]}${test.total ? ` (${test.passed} of ${test.total})` : ''}`, summary,
].filter(Boolean).join('. ');

const historyFile = (folder) => path.join(folder, 'history.md');

/** The last few runs, so a repeating automation doesn't pick the same thing twice. */
export function readHistory(folder) {
  if (!fs.existsSync(historyFile(folder))) return '';
  return fs.readFileSync(historyFile(folder), 'utf8').split(/\n(?=## )/).slice(-HISTORY_KEEP).join('\n').trim();
}

export function addHistory(folder, { loops, summary, branch, pull }) {
  const entry = `## ${new Date().toISOString().slice(0, 10)}\n\n${[summary, ...loops.map((loop) => loop.reason), branch && `The changes are on the branch ${branch}${pull ? `, in the pull request ${pull}` : ''}. They may not be merged yet.`].filter(Boolean).join('\n')}`;
  writeFileAtomic(historyFile(folder), `${[readHistory(folder), entry].filter(Boolean).join('\n\n')}\n`);
}
