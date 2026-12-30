// Compares a folder with how it looked last time. HEARTH_STATE_DIR is kept between runs.
import fs from 'node:fs';
import path from 'node:path';

const folder = process.env.HEARTH_INPUT_FOLDER;
const memory = path.join(process.env.HEARTH_STATE_DIR, 'folder-changes.json');
const report = (outcome, summary, metrics) => fs.writeFileSync(process.env.HEARTH_OUTCOME_FILE, JSON.stringify({ outcome, summary, metrics }));

const now = {};
let skipped = 0;
const walk = (dir, depth) => {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) {
    if (dir === folder) throw error;
    skipped++;
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (depth < 4) walk(full, depth + 1); } else if (entry.isFile()) {
      try { const { size, mtimeMs } = fs.statSync(full); now[path.relative(folder, full)] = [size, Math.round(mtimeMs)]; } catch { skipped++; }
    }
  }
};
walk(folder, 0);

const saved = fs.existsSync(memory) ? JSON.parse(fs.readFileSync(memory, 'utf8')) : null;
const before = saved?.folder === folder ? saved.files : null;
fs.writeFileSync(memory, JSON.stringify({ folder, files: now }));

const size = (bytes) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1000)} KB`);
const count = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;
const total = Object.keys(now).length;

if (!before) {
  const newest = Object.entries(now).sort((a, b) => b[1][1] - a[1][1]).slice(0, 15);
  console.log(`## First look at ${folder}\n\nThere are ${count(total)}. The next run will list what changed.\n\n| Newest files | Size |\n|---|---|\n${newest.map(([name, [bytes]]) => `| ${name.replaceAll('|', '\\|')} | ${size(bytes)} |`).join('\n')}`);
  report('results', `Found ${count(total)}. The next run will show what changed.`, { files: total });
} else {
  const added = Object.keys(now).filter((name) => !before[name]);
  const changed = Object.keys(now).filter((name) => before[name] && before[name].join() !== now[name].join());
  const deleted = Object.keys(before).filter((name) => !now[name]);
  const section = (title, names) => (names.length ? `### ${title}\n\n${names.slice(0, 100).map((name) => `- ${name}${now[name] ? ` (${size(now[name][0])})` : ''}`).join('\n')}${names.length > 100 ? `\n- and ${names.length - 100} more` : ''}\n\n` : '');
  if (added.length + changed.length + deleted.length) {
    console.log(`## Changes in ${folder}\n\n${section('New', added)}${section('Changed', changed)}${section('Deleted', deleted)}`);
    report('results', `${added.length} new, ${changed.length} changed, ${deleted.length} deleted.`, { new: added.length, changed: changed.length, deleted: deleted.length });
  } else {
    console.log(`Nothing changed in ${folder}.`);
    report('nothing', 'Nothing changed since the last run.', { new: 0, changed: 0, deleted: 0 });
  }
}
if (skipped) console.error(`${count(skipped)} or folders could not be read and were left out.`);
