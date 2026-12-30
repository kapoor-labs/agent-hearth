// The small part of YAML that agent and skill files use: text, numbers, true/false and lists.
function scalar(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    try { return JSON.parse(value); } catch { return value.slice(1, value.endsWith('"') ? -1 : undefined); }
  }
  if (value.startsWith("'")) return value.slice(1, value.endsWith("'") ? -1 : undefined).replaceAll("''", "'");
  if (value === 'true' || value === 'false') return value === 'true';
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value.replace(/\s+#.*$/, '');
}

function inlineList(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch { /* unquoted items */ }
  return raw.slice(1, -1).split(',').map((item) => scalar(item)).filter((item) => item !== '');
}

export function parseFrontmatter(text) {
  const normalized = text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(normalized);
  if (!match) return { data: {}, body: normalized.trim() };
  const data = {};
  const lines = match[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const pair = /^([\w-]+):[ \t]*(.*)$/.exec(lines[i]);
    if (!pair) continue;
    const [, key, raw] = pair;
    const nested = [];
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || /^-\s/.test(lines[i + 1]) || (/^[>|]/.test(raw) && !lines[i + 1].trim()))) nested.push(lines[++i]);
    if (/^[>|]/.test(raw)) data[key] = nested.map((line) => line.trim()).join(raw[0] === '>' ? ' ' : '\n').trim();
    else if (!raw && nested.length && nested.every((line) => /^\s*-\s/.test(line))) data[key] = nested.map((line) => scalar(line.replace(/^\s*-\s/, '')));
    else if (raw.startsWith('[') && raw.trimEnd().endsWith(']')) data[key] = inlineList(raw.trim());
    else if (raw) data[key] = scalar([raw, ...nested.map((line) => line.trim())].join(' '));
  }
  return { data, body: normalized.slice(match[0].length).trim() };
}

export function formatFrontmatter(data, body) {
  const lines = Object.entries(data)
    .filter(([, value]) => value !== undefined && value !== '' && !(Array.isArray(value) && !value.length))
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  return `---\n${lines.join('\n')}\n---\n\n${body.trim()}\n`;
}
