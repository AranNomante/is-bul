import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const ROOT = join(import.meta.dirname, '..');

export function openDb(): DatabaseSync {
  mkdirSync(join(ROOT, 'data', 'tmp'), { recursive: true });
  const db = new DatabaseSync(join(ROOT, 'data', 'isbul.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      company TEXT NOT NULL,
      title TEXT NOT NULL,
      location TEXT NOT NULL,
      remote INTEGER,
      url TEXT NOT NULL,
      description TEXT NOT NULL,
      salary TEXT,
      posted_at TEXT,
      dedupe_key TEXT NOT NULL,
      lane_hint TEXT NOT NULL,
      relevance INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      notes TEXT NOT NULL DEFAULT '',
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_dedupe ON jobs (dedupe_key);
    CREATE TABLE IF NOT EXISTS evaluations (
      job_id TEXT PRIMARY KEY REFERENCES jobs (id),
      lane TEXT NOT NULL,
      score INTEGER NOT NULL,
      remote TEXT NOT NULL,
      remote_evidence TEXT NOT NULL,
      requirements TEXT NOT NULL,
      verdict TEXT NOT NULL,
      summary TEXT NOT NULL,
      evaluated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fetch_log (
      source_key TEXT PRIMARY KEY,
      last_run TEXT NOT NULL
    );
  `);
  return db;
}
