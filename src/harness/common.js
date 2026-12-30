import fs from 'node:fs';
import path from 'node:path';
import { formatFrontmatter } from '../core/frontmatter.js';
import { ensureDir, writeFileAtomic } from '../core/paths.js';

/** Copies the chosen skills into a folder only this step can see. */
export function copySkills(skills, target) {
  for (const { id, folder } of skills) fs.cpSync(folder, path.join(ensureDir(target), id), { recursive: true, dereference: true });
}

export const writeAgentFile = (file, data, body) => writeFileAtomic(file, formatFrontmatter(data, body));

export const short = (value, limit = 4000) => {
  const string = typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value);
  return string.length > limit ? `${string.slice(0, limit)}\n… ${string.length - limit} more characters in the full log` : string;
};

/** Turns tool arguments into one readable line. */
export function describeArguments(input = {}) {
  const value = input.command ?? input.path ?? input.file_path ?? input.url ?? input.query ?? input.pattern ?? input.skill;
  if (typeof value === 'string') return short(value, 600);
  return Object.keys(input).length ? short(input, 600) : '';
}

export function toolLabel(name) {
  const known = {
    bash: 'Ran a command', powershell: 'Ran a command', Bash: 'Ran a command', PowerShell: 'Ran a command', view: 'Read a file', Read: 'Read a file',
    create: 'Created a file', Write: 'Created a file', edit: 'Edited a file', Edit: 'Edited a file', apply_patch: 'Edited files', grep: 'Searched files', rg: 'Searched files', Grep: 'Searched files',
    glob: 'Looked for files', Glob: 'Looked for files', web_fetch: 'Opened a web page', WebFetch: 'Opened a web page', web_search: 'Searched the web', WebSearch: 'Searched the web', skill: 'Used a skill', Skill: 'Used a skill',
  };
  return known[name] ?? `Used ${name.replace(/^mcp__/, '').replace(/__/g, ': ')}`;
}
