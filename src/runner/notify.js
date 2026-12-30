import { deliver } from '../connections/index.js';
import { escapeHtml, renderMarkdown } from '../core/markdown.js';

const HEADLINES = { results: 'Found something', nothing: 'Nothing to report', review: 'Needs your review', unknown: 'Finished' };
const MAX_BODY = 60_000;

/** Decides what, if anything, this run should email. */
export function mailFor({ run, definition, streak }) {
  const { notify } = definition;
  if (!notify) return null;
  const problem = run.status === 'failed' || run.outcome === 'review';
  const wanted = notify.when === 'always' || problem || (notify.when === 'useful' && run.outcome !== 'nothing');
  if (wanted) return run.status === 'failed' ? 'Failed' : HEADLINES[run.outcome] ?? 'Finished';
  if (definition.emptyRunNotice && streak === definition.emptyRunNotice) return `${streak} runs in a row found nothing`;
  return null;
}

export async function sendRunEmail({ run, definition, resultText, streak }) {
  const headline = mailFor({ run, definition, streak });
  if (!headline) return false;
  const lead = run.status === 'failed' ? run.error : run.summary;
  const quiet = headline.includes('in a row');
  const body = quiet ? 'You may want to change what this automation looks for, or pause it.' : resultText.slice(0, MAX_BODY);
  const metrics = Object.entries(run.metrics ?? {}).map(([name, value]) => `${name}: ${value}`).join(' · ');
  await deliver(definition.notify.connection, {
    to: definition.notify.to,
    subject: `${definition.name}: ${headline}`,
    text: [headline, lead, metrics, body, `Run ${run.id}. Open Hearth to see the full log.`].filter(Boolean).join('\n\n'),
    html: `<!doctype html><html><body style="margin:0;background:#f4eee3;padding:24px 12px;font:16px/1.55 -apple-system,'Segoe UI',sans-serif;color:#2b2723"><div style="max-width:640px;margin:auto;background:#fdfaf4;border:1px solid #ddd2c1;border-radius:6px;padding:28px"><p style="margin:0;color:#6f655b;font-size:14px">${escapeHtml(definition.name)}</p><h1 style="font:500 28px/1.2 Georgia,serif;margin:4px 0 12px">${escapeHtml(headline)}</h1>${lead ? `<p style="margin:0 0 12px">${escapeHtml(lead)}</p>` : ''}${metrics ? `<p style="color:#5a5047;font-size:14px">${escapeHtml(metrics)}</p>` : ''}${body ? `<hr style="border:0;border-top:1px solid #ddd2c1;margin:20px 0">${renderMarkdown(body)}` : ''}<p style="color:#6f655b;font-size:13px;margin-top:24px">Run ${escapeHtml(run.id)}. Open Hearth to see the full log.</p></div></body></html>`,
  });
  return true;
}
