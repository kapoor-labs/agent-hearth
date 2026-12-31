import fs from 'node:fs';
import path from 'node:path';
import { getRun, getSteps, update } from '../core/db.js';
import { asksFirst, readItem } from '../core/definitions.js';
import { hasRepeat } from '../core/plan.js';
import { runDir } from '../core/paths.js';
import { stepFolder } from './step.js';

const simple = (definition) => !hasRepeat(definition) && !definition.separateCopy && !asksFirst(definition);

/** Where a failed run can pick up again, or null when it has to start over. */
export function continuePoint(run) {
  if (run?.status !== 'failed' || run.definition.tryout || run.definition.broken) return null;
  const current = readItem('automations', run.automation_id);
  if (!current || current.broken || !simple(current) || !simple(run.definition)) return null;
  if ((current.folder || '') !== (run.definition.folder || '')) return null;
  const rows = getSteps(run.id);
  const last = rows.findLast((row) => !['not_run', 'pending'].includes(row.status));
  if (last?.status !== 'failed' || last.idx < 1 || !current.steps[last.idx]) return null;
  if (!rows.slice(0, last.idx).some((row) => row.status === 'succeeded')) return null;
  const before = (definition) => JSON.stringify(definition.steps.slice(0, last.idx));
  if (before(current) !== before(run.definition)) return null;
  return { position: last.idx, name: rows[last.idx].name };
}

/** Copies what the earlier run already finished into this one, and returns what the next step starts from. */
export function carryOver({ runId, definition, cwd }) {
  const { runId: from, position } = definition.resume;
  const earlier = getSteps(from).slice(0, position);
  if (!getRun(from) || earlier.length < position) throw new Error('The earlier run was deleted, so this one can’t continue from it.');
  const copy = (source, target) => { if (fs.existsSync(source)) fs.cpSync(source, target, { recursive: true, verbatimSymlinks: true }); };
  if (!definition.folder) copy(path.join(runDir(from), 'work'), cwd);
  const rows = getSteps(runId);
  const kept = { input: { dir: null, text: '' }, resultText: '', softFailure: '', metrics: {} };
  for (const old of earlier) {
    const { name } = rows[old.idx];
    const folder = stepFolder(runId, old.idx, name);
    copy(stepFolder(from, old.idx, old.name), folder);
    const { status, outcome, summary, metrics, error, attempts, model, started_at, finished_at } = old;
    // Usage stays with the earlier run, so nothing is counted twice.
    update('steps', { run_id: runId, idx: old.idx }, { status, outcome, summary, metrics, error, attempts, model, started_at, finished_at, usage: null });
    if (status === 'failed') kept.softFailure = `${name} failed, and the run carried on without it.`;
    if (status !== 'succeeded') continue;
    const dir = path.join(folder, 'output');
    const file = [path.join(folder, 'text.md'), path.join(dir, 'result.md')].find((candidate) => fs.existsSync(candidate));
    const text = file ? fs.readFileSync(file, 'utf8').trim() : '';
    fs.mkdirSync(dir, { recursive: true });
    kept.input = { dir, text };
    if (text) kept.resultText = text;
    Object.assign(kept.metrics, metrics);
  }
  return kept;
}
