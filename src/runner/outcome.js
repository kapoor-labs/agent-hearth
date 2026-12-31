export const OUTCOMES = ['results', 'nothing', 'review'];

export function cleanOutcome(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const metrics = {};
  for (const [name, amount] of Object.entries(value.metrics ?? {}).slice(0, 20)) if (Number.isFinite(amount)) metrics[name.slice(0, 40)] = amount;
  const review = cleanVerdict(value) ?? cleanTest(value);
  const outcome = OUTCOMES.includes(value.outcome) ? value.outcome : review && (review.verdict === 'approved' || review.test === 'passed' ? 'results' : 'review');
  if (!outcome) return null;
  return { outcome, summary: typeof value.summary === 'string' ? value.summary.trim().slice(0, 500) : '', metrics, stop: value.stop === true, ...review };
}

function countChecks(checklist) {
  const count = (value) => (Number.isInteger(value) && value >= 0 ? value : null);
  const [passed, total] = [count(checklist?.passed), count(checklist?.total)];
  return passed !== null && total !== null && total > 0 && passed <= total ? { passed, total } : null;
}

/** Only a plain “approved” with counted checks that all passed counts as approval. */
function cleanVerdict({ verdict, checklist }) {
  if (typeof verdict !== 'string' || !verdict.trim()) return null;
  const checks = countChecks(checklist);
  if (verdict.trim().toLowerCase() !== 'approved') return { verdict: 'changes', ...(checks ? { checklist: checks } : {}) };
  if (!checks) return { verdict: 'unclear' };
  return { verdict: checks.passed === checks.total ? 'approved' : 'changes', checklist: checks };
}

/** “Passed” needs at least one counted check, and all of them passed. */
function cleanTest({ test, checklist }) {
  if (typeof test !== 'string' || !test.trim()) return null;
  const checks = countChecks(checklist);
  const said = test.trim().toLowerCase();
  const result = said === 'passed' ? (!checks ? 'unclear' : checks.passed === checks.total ? 'passed' : 'failed') : said === 'failed' ? 'failed' : 'unclear';
  return { test: result, ...(checks ? { checklist: checks } : {}) };
}

/** Reads the closing ```outcome block of an agent's answer and returns the answer without it. */
export function readAgentOutcome(text) {
  const blocks = [...text.matchAll(/```outcome\s*\n([\s\S]*?)\n?\s*```/g)];
  const last = blocks.at(-1);
  if (!last) return { report: null, text: text.trim() };
  let report = null;
  try { report = cleanOutcome(JSON.parse(last[1])); } catch { /* treated as not reported */ }
  return { report, text: (text.slice(0, last.index) + text.slice(last.index + last[0].length)).trim() };
}

/** Review from any step wins; otherwise the last step that reported speaks for the run. */
export function runOutcome(steps) {
  const reported = steps.filter((step) => step.outcome && step.outcome !== 'unknown');
  const chosen = reported.filter((step) => step.outcome === 'review').at(-1) ?? reported.at(-1);
  return { outcome: chosen?.outcome ?? 'unknown', summary: chosen?.summary ?? '' };
}

export function sumUsage(steps) {
  const total = {};
  for (const { usage } of steps) {
    for (const [key, value] of Object.entries(usage ?? {})) if (Number.isFinite(value)) total[key] = (total[key] ?? 0) + value;
  }
  const models = [...new Set(steps.map((step) => step.usage?.model).filter(Boolean))];
  if (models.length) total.model = models.join(', ');
  return total;
}
