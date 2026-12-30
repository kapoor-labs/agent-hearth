export const OUTCOMES = ['results', 'nothing', 'review'];

export function cleanOutcome(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const metrics = {};
  for (const [name, amount] of Object.entries(value.metrics ?? {}).slice(0, 20)) if (Number.isFinite(amount)) metrics[name.slice(0, 40)] = amount;
  if (!OUTCOMES.includes(value.outcome)) return null;
  return { outcome: value.outcome, summary: typeof value.summary === 'string' ? value.summary.trim().slice(0, 500) : '', metrics, stop: value.stop === true };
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
