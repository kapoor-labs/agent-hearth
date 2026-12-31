import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { appHome, ensureDir, homePath } from './paths.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, automation_id TEXT NOT NULL, automation_name TEXT NOT NULL,
  trigger TEXT NOT NULL, status TEXT NOT NULL, outcome TEXT, summary TEXT, error TEXT,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, heartbeat_at TEXT, handled_at TEXT, pid INTEGER,
  harness TEXT, metrics TEXT, usage TEXT, definition TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_created ON runs(created_at DESC);
CREATE INDEX IF NOT EXISTS runs_automation ON runs(automation_id, created_at DESC);
CREATE TABLE IF NOT EXISTS steps (
  run_id TEXT NOT NULL, idx INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, ref TEXT NOT NULL,
  harness TEXT, model TEXT, status TEXT NOT NULL, outcome TEXT, summary TEXT, error TEXT, attempts INTEGER DEFAULT 0,
  started_at TEXT, finished_at TEXT, metrics TEXT, usage TEXT, child_pid INTEGER, child_mark TEXT,
  PRIMARY KEY (run_id, idx)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, step_idx INTEGER, at TEXT NOT NULL,
  type TEXT NOT NULL, title TEXT, text TEXT
);
CREATE INDEX IF NOT EXISTS events_run ON events(run_id, id);
CREATE TABLE IF NOT EXISTS controls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, action TEXT NOT NULL, step_idx INTEGER, handled INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS skips (automation_id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS locks (automation_id TEXT PRIMARY KEY, run_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS checks (id TEXT PRIMARY KEY, ok INTEGER, message TEXT, checked_at TEXT, used_at TEXT);
`;

// Added after the first release. Existing databases get them the first time they are opened.
const ADDED = { runs: { loops: 'TEXT', copy: 'TEXT', setup: 'TEXT', result: 'TEXT' }, steps: { round: 'INTEGER', rounds: 'INTEGER' } };

function addColumns(handle) {
  for (const [table, columns] of Object.entries(ADDED)) {
    const names = () => handle.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
    for (const [name, type] of Object.entries(columns)) {
      if (names().includes(name)) continue;
      // The app and a scheduled run can open an old database at the same moment.
      try { handle.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`); } catch (error) { if (!names().includes(name)) throw error; }
    }
  }
}

let open;

export function db() {
  const file = homePath('hearth.db');
  if (open?.file === file) return open.handle;
  open?.handle.close();
  ensureDir(appHome());
  const handle = new DatabaseSync(file);
  handle.exec('PRAGMA busy_timeout = 8000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  handle.exec(SCHEMA);
  addColumns(handle);
  open = { file, handle };
  return handle;
}

export function closeDb() {
  open?.handle.close();
  open = undefined;
}

export const now = () => new Date().toISOString();
export const all = (sql, ...params) => db().prepare(sql).all(...params);
export const one = (sql, ...params) => db().prepare(sql).get(...params);
export const exec = (sql, ...params) => db().prepare(sql).run(...params);

export function transaction(work) {
  const handle = db();
  handle.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    handle.exec('COMMIT');
    return result;
  } catch (error) {
    handle.exec('ROLLBACK');
    throw error;
  }
}

export function update(table, where, patch) {
  const keys = Object.keys(patch);
  const conditions = Object.keys(where);
  const encode = (value) => (value === undefined ? null : value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
  exec(
    `UPDATE ${table} SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE ${conditions.map((key) => `${key} = ?`).join(' AND ')}`,
    ...keys.map((key) => encode(patch[key])), ...Object.values(where),
  );
}

export function newRunId() {
  const stamp = now().replace(/[-:]/g, '').slice(0, 15).replace('T', '-');
  return `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

const parse = (row, keys) => {
  if (!row) return null;
  const copy = { ...row };
  for (const key of keys) copy[key] = copy[key] ? JSON.parse(copy[key]) : null;
  return copy;
};
export const readRun = (row) => parse(row, ['metrics', 'usage', 'definition', 'loops', 'copy', 'setup']);
export const readStep = (row) => parse(row, ['metrics', 'usage']);
export const getRun = (id) => readRun(one('SELECT * FROM runs WHERE id = ?', id));
export const getSteps = (id) => all('SELECT * FROM steps WHERE run_id = ? ORDER BY idx', id).map(readStep);

export function createRun({ definition, automationId, trigger, status = 'queued', ...rest }) {
  const id = newRunId();
  exec(
    'INSERT INTO runs (id, automation_id, automation_name, trigger, status, created_at, harness, definition) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, automationId, definition.name, trigger, status, now(), definition.harness ?? null, JSON.stringify(definition),
  );
  if (Object.keys(rest).length) update('runs', { id }, rest);
  return id;
}

export const recordCheck = (id, ok, message) => exec(
  `INSERT INTO checks (id, ok, message, checked_at) VALUES (?, ?, ?, ?)
   ON CONFLICT(id) DO UPDATE SET ok = excluded.ok, message = excluded.message, checked_at = excluded.checked_at`,
  id, ok ? 1 : 0, message, now(),
);
export const recordUse = (id) => exec(
  'INSERT INTO checks (id, used_at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET used_at = excluded.used_at', id, now(),
);
