import { h, icon } from './dom.js';
import { renderMarkdown } from './markdown.js';

let nextId = 0;
export const uid = (prefix = 'f') => `${prefix}-${++nextId}`;

export function button(label, { icon: name, kind = '', onclick, key, title, type = 'button', disabled } = {}) {
  const node = h('button', { type, class: `btn ${kind}`, 'data-key': key ?? label, title, disabled }, name && icon(name), kind.includes('icon-only') ? h('span', { class: 'sr' }, label) : label);
  if (kind.includes('icon-only')) node.title = title ?? label;
  if (onclick) node.addEventListener('click', async (event) => {
    if (node.getAttribute('aria-busy') === 'true') return;
    node.setAttribute('aria-busy', 'true');
    try { await onclick(event); } catch (error) { toast(error.message, 'alert'); } finally { node.removeAttribute('aria-busy'); }
  });
  return node;
}
export const linkButton = (label, href, { icon: name, kind = '' } = {}) => h('a', { class: `btn ${kind}`, href, 'data-key': label }, name && icon(name), label);

export function toast(message, name = 'check', link) {
  const node = h('div', { class: 'toast' }, icon(name), h('div', null, message, link && [' ', h('a', { href: link.href }, link.label)]));
  document.getElementById('toasts').append(node);
  setTimeout(() => node.remove(), name === 'alert' ? 9000 : 4500);
}

export function confirmBox({ title, message, action, danger = false }) {
  return new Promise((resolve) => {
    const heading = uid('dialog');
    const box = h('dialog', { 'aria-labelledby': heading }, h('h2', { id: heading }, title), h('p', null, message),
      h('div', { class: 'actions' },
        button('Go back', { kind: 'plain', onclick: () => box.close() }),
        button(action, { icon: danger ? 'trash' : undefined, onclick: () => box.close('yes') })));
    box.addEventListener('close', () => { resolve(box.returnValue === 'yes'); box.remove(); });
    document.body.append(box);
    box.showModal();
  });
}

const RESULT = {
  results: ['Found something', 'check', 'good'], nothing: ['Nothing to report', 'minus', 'wait'], review: ['Needs your review', 'eye', 'look'], unknown: ['Finished', 'check', 'wait'],
};
const STATUS = {
  running: ['Running', 'spinner', 'live'], queued: ['Waiting', 'clock', 'wait'], failed: ['Failed', 'cross', 'bad'], cancelled: ['Cancelled', 'stop', 'wait'], skipped: ['Skipped', 'skip', 'wait'],
  pending: ['Waiting', 'clock', 'wait'], not_run: ['Not run', 'minus', 'wait'],
};
/** [words, icon, look] for a run or a step. */
export const lookOf = (run) => (run.status === 'succeeded' ? RESULT[run.outcome] ?? RESULT.unknown : STATUS[run.status] ?? RESULT.unknown);
export function stamp(run) {
  const [label, name, look] = run.handled_at && run.outcome === 'review' ? ['Reviewed', 'check', 'wait'] : lookOf(run);
  return h('span', { class: `stamp ${look}` }, icon(name), label);
}
export const TRIGGERS = { manual: 'Started by you', schedule: 'On schedule', cli: 'From the terminal' };
export const HARNESS = { copilot: 'Copilot CLI', claude: 'Claude Code' };

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
export const exact = (at) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export function when(at) {
  if (!at) return '';
  const date = new Date(at);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - start) / 86_400_000);
  const names = { 0: 'Today', '-1': 'Yesterday', 1: 'Tomorrow' };
  return `${names[days] ?? day.format(date)}, ${clock.format(date)}`;
}
/** The same, for use inside a sentence: “Tested today, 8:00 AM”. */
export const whenInline = (at) => when(at).replace(/^(Today|Yesterday|Tomorrow)/, (day) => day.toLowerCase());
export function took(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 1) return 'under 1s';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${Math.round(seconds % 60)}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
export const tookOf = (item) => (item.started_at ? took((Date.parse(item.finished_at ?? new Date().toISOString()) - Date.parse(item.started_at)) / 1000) : '');
/** Durations of things still going count up without a redraw. */
export const ticking = (item) => h('span', { class: 'num', ...(item.finished_at || !item.started_at ? {} : { 'data-since': item.started_at }) }, tookOf(item));
setInterval(() => document.querySelectorAll('[data-since]').forEach((node) => { node.textContent = tookOf({ started_at: node.dataset.since }); }), 1000);

export const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
const round = (value) => (value >= 10 ? Math.round(value) : Math.round(value * 100) / 100);
export function usageText(usage) {
  if (!usage) return '';
  return [usage.credits && plural(round(usage.credits), 'AI credit'), !usage.credits && usage.premiumRequests && plural(round(usage.premiumRequests), 'premium request'), usage.dollars && `$${usage.dollars.toFixed(usage.dollars < 0.1 ? 3 : 2)}`].filter(Boolean).join(', ');
}
export const prose = (text) => h('div', { class: 'prose', innerHTML: renderMarkdown(text.replace(/```outcome[\s\S]*?(```|$)/g, '').trim()) });

/** Where a run is now: “Step 2 of 3: Write it”, or “Round 3 of 15: Developer” inside a repeat. */
export const progressText = ({ step, stepCount }) => (!step ? '' : step.round ? `Round ${step.round} of ${step.rounds}: ${step.name}` : `Step ${step.index + 1} of ${stepCount}: ${step.name}`);

export function runRow(run, { showName = true } = {}) {
  const live = progressText(run);
  return h('li', { class: 'row run-row link-row' }, stamp(run),
    h('div', null, h('h3', null, h('a', { href: `/runs/${run.id}`, 'data-key': run.id }, showName ? run.automation_name : run.error || run.summary || live || TRIGGERS[run.trigger] || 'Run')),
      showName && h('p', { class: 'sub' }, live || run.error || run.summary || TRIGGERS[run.trigger]),
      run.found && h('p', { class: 'sub' }, `In the result: ${run.found}`)),
    h('div', { class: 'when', title: exact(run.created_at) }, when(run.created_at)), h('div', { class: 'took' }, ticking(run)));
}

/** Label, control, help and error, joined up for screen readers. */
export function field({ label, help, control, name, optional }) {
  control.id ||= uid();
  const helpId = `${control.id}-help`;
  if (help) control.setAttribute('aria-describedby', helpId);
  return h('div', { class: 'field', 'data-field': name }, h('label', { for: control.id }, label, optional && h('span', { class: 'quiet small' }, ' (optional)')), control, help && h('p', { class: 'help', id: helpId }, help));
}
export const input = (value, onchange, props = {}) => h('input', { type: 'text', value: value ?? '', autocomplete: 'off', oninput: (event) => onchange(event.target.value), ...props });
export const area = (value, onchange, props = {}) => h('textarea', { value: value ?? '', oninput: (event) => onchange(event.target.value), ...props });
export const choose = (value, options, onchange, props = {}) => h('select', { ...props, onchange: (event) => onchange(event.target.value), value: value ?? '' }, options.map(([key, label]) => h('option', { value: key }, label)));
export const check = (label, help, checked, onchange, props = {}) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange: (event) => onchange(event.target.checked), ...props }), h('span', null, h('b', null, label), help && h('span', null, help)));
export function pills(label, value, options, onchange) {
  const name = uid('pills');
  return h('div', { class: 'pills', role: 'radiogroup', 'aria-label': label }, options.map(([key, text]) => h('label', { class: 'pill' }, h('input', { type: 'radio', name, 'data-key': `${label}-${key}`, checked: key === value, onchange: () => onchange(key) }), h('span', null, text))));
}
/** Models to offer for a CLI, with the ones on this computer first. */
export const modelsOf = (harness) => [...(harness?.local ?? []).map(({ id, name }) => [id, `${name}, on this computer, no credits`]), ...(harness?.models ?? [])];
export function suggest(value, options, onchange, props = {}) {
  const id = uid('list');
  return { control: input(value, onchange, { list: id, spellcheck: 'false', ...props }), list: h('datalist', { id }, options.map((option) => (Array.isArray(option) ? h('option', { value: option[0], label: option[1] }) : h('option', { value: option })))) };
}
/** Tab indents, as in any code editor. Esc then Tab moves on, so the keyboard is never stuck. */
export function codeArea(value, onchange, props = {}) {
  let leaving = false;
  const node = area(value, onchange, { class: 'code', spellcheck: 'false', autocapitalize: 'off', wrap: 'off', ...props });
  node.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { leaving = true; return; }
    if (event.key === 'Tab' && !event.shiftKey && !leaving) { event.preventDefault(); node.setRangeText('  ', node.selectionStart, node.selectionEnd, 'end'); onchange(node.value); }
    leaving = false;
  });
  return node;
}

/** Puts each message beside its field, and moves to the first one. */
export function showErrors(root, fields = {}, { focus = true } = {}) {
  root.querySelectorAll('.field-error').forEach((node) => node.remove());
  root.querySelectorAll('[aria-invalid]').forEach((node) => { node.removeAttribute('aria-invalid'); node.removeAttribute('aria-errormessage'); });
  let first;
  for (const [name, message] of Object.entries(fields)) {
    const holder = root.querySelector(`[data-field="${CSS.escape(name)}"]`);
    if (!holder) continue;
    for (let parent = holder.closest('details'); parent; parent = parent.parentElement.closest('details')) parent.open = true;
    const id = uid('error');
    const control = holder.querySelector('input, select, textarea, button');
    control?.setAttribute('aria-invalid', 'true');
    control?.setAttribute('aria-errormessage', id);
    holder.append(h('p', { class: 'error field-error', id }, icon('alert'), message));
    first ??= control ?? holder;
  }
  if (first && focus) { first.focus({ preventScroll: true }); first.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
}

export const pageHead = ({ title, lede, back, actions }) => h('div', { class: 'page-head' }, h('div', null, back && h('a', { class: 'back', href: back.href }, icon('back'), back.label), h('h1', { tabindex: '-1' }, title), lede && h('p', { class: 'lede' }, lede)), actions && h('div', { class: 'actions' }, actions));
export const section = (title, side, ...children) => h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, title), side && (typeof side === 'string' ? h('p', null, side) : side)), children);
export const emptyState = (title, message, ...actions) => h('div', { class: 'empty' }, h('h3', null, title), h('p', null, message), h('div', { class: 'actions' }, actions));
