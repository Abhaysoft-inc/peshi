import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS matters (
  id INTEGER PRIMARY KEY,
  court TEXT NOT NULL,
  case_number TEXT NOT NULL,   -- as typed
  case_key TEXT NOT NULL,      -- as matched, e.g. WPC/19534/2026
  cnr TEXT,
  title TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (court, case_key)
);
CREATE TABLE IF NOT EXISTS advocate_names (
  name_key TEXT PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cause_lists (
  id INTEGER PRIMARY KEY,
  court TEXT NOT NULL,
  list_date TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  hash TEXT NOT NULL,          -- an unchanged file is not read again
  entry_count INTEGER NOT NULL, -- 0: a notice, a scan or a layout we cannot read
  fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  list_id INTEGER NOT NULL REFERENCES cause_lists(id) ON DELETE CASCADE,
  item_no TEXT NOT NULL,
  court_room TEXT NOT NULL,
  judges TEXT NOT NULL,
  stage TEXT NOT NULL,
  case_text TEXT NOT NULL,
  parties TEXT NOT NULL,
  remarks TEXT NOT NULL,
  page INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS entries_list ON entries (list_id);
CREATE TABLE IF NOT EXISTS entry_keys (
  kind TEXT NOT NULL CHECK (kind IN ('case', 'advocate')),
  key TEXT NOT NULL,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  PRIMARY KEY (kind, key, entry_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS entry_keys_entry ON entry_keys (entry_id);
CREATE TABLE IF NOT EXISTS readings (
  court TEXT PRIMARY KEY,
  slot TEXT NOT NULL,          -- the scheduled reading last completed
  checked_at TEXT NOT NULL,
  error TEXT                   -- why the last attempt failed, or NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  matter_id INTEGER NOT NULL REFERENCES matters(id),
  order_date TEXT,
  order_no TEXT NOT NULL,
  judge TEXT NOT NULL,
  file TEXT NOT NULL,          -- inside data/orders
  hash TEXT NOT NULL,
  saved_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (matter_id, hash)
);
`;

export type Db = DatabaseSync;

/** Opens (and creates) the database; ":memory:" for tests. */
export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

export function transaction<T>(db: Db, work: () => T): T {
  db.exec('BEGIN');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
