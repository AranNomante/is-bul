import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MAX_AGE_DAYS } from './filter.ts';
import { guard, type PostingText } from './guard.ts';
import { dedupeKey } from './text.ts';

export const ROOT = join(import.meta.dirname, '..');

export function openDb(file = join(ROOT, 'data', 'isbul.db')): DatabaseSync {
  mkdirSync(join(ROOT, 'data', 'tmp'), { recursive: true });
  // Another command may be writing: wait for it, up to 5 s.
  const db = new DatabaseSync(file, { timeout: 5000 });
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
      last_seen TEXT NOT NULL,
      flags TEXT NOT NULL DEFAULT '',
      applied_at TEXT,
      apply_url TEXT,
      apply_questions INTEGER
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
      evaluated_at TEXT NOT NULL,
      kind TEXT,
      triage_score INTEGER,
      triage_verdict TEXT
    );
    CREATE TABLE IF NOT EXISTS fetch_log (
      source_key TEXT PRIMARY KEY,
      last_run TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES jobs (id),
      kind TEXT NOT NULL,
      date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_job ON events (job_id);
    CREATE TABLE IF NOT EXISTS linkedin_read (
      id TEXT PRIMARY KEY,
      read_at TEXT NOT NULL
    );
  `);
  addFlags(db);
  addAppliedAt(db);
  addApplyUrl(db);
  addEvalKind(db);
  renewKeys(db);
  return db;
}

/** Up to 0.13.0 "C++", "C#" and "C" gave one `dedupe_key`. The stored keys are made again once, so a stored posting still finds its twins. */
function renewKeys(db: DatabaseSync): void {
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version >= 1) return;
  const rows = db.prepare(`SELECT id, company, title FROM jobs WHERE title LIKE '%c++%' OR title LIKE '%c#%' OR title LIKE '%f#%'`).all() as { id: string; company: string; title: string }[];
  const update = db.prepare('UPDATE jobs SET dedupe_key = ? WHERE id = ?');
  for (const r of rows) update.run(dedupeKey(r.company, r.title), r.id);
  db.exec('PRAGMA user_version = 1');
}

// Keys of employers that hide their name, or whose name was not found: two of them with one title are not one posting.
const UNNAMED = /^(?:|unknown|gizli(?:-firma|-sirket)?|confidential(?:-company)?):/;

/**
 * `evaluations.kind` is `triage` or `check` (`save-evals --check`). When a check replaces a triage, `triage_score` and
 * `triage_verdict` keep the triage's, so `stats` can compare the two. A database made before them gets the columns empty, with
 * no row changed: the kind of its rows is unknown.
 */
function addEvalKind(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(evaluations)').all() as unknown as { name: string }[];
  if (columns.some((c) => c.name === 'kind')) return;
  db.exec('ALTER TABLE evaluations ADD COLUMN kind TEXT');
  db.exec('ALTER TABLE evaluations ADD COLUMN triage_score INTEGER');
  db.exec('ALTER TABLE evaluations ADD COLUMN triage_verdict TEXT');
}

/**
 * The stored posting a new one repeats (same `dedupeKey`: company and title), in any source or city: the first one seen. A
 * closed posting is no twin, nor is one no source has shown for MAX_AGE_DAYS, so a role opened again comes back as a new posting. With `employerPage` (the new one
 * links to the employer's own board), a Himalayas posting the owner has not acted on is no twin either: Himalayas' API terms
 * forbid putting a direct link on its jobs, so the employer's posting gets its own row. A posting without its employer's name
 * has no twin.
 */
export function twinLookup(db: DatabaseSync, now = Date.now()): (key: string, employerPage?: boolean) => { id: string; location: string } | undefined {
  const q = db.prepare(`SELECT id, location FROM jobs WHERE dedupe_key = ?1 AND status != 'closed' AND last_seen > ?3
      AND NOT (?2 AND source = 'himalayas' AND status IN ('new', 'evaluated'))
    ORDER BY first_seen, id LIMIT 1`);
  const since = new Date(now - MAX_AGE_DAYS * 86_400_000).toISOString();
  return (key, employerPage = false) =>
    UNNAMED.test(key) ? undefined : (q.get(key, employerPage ? 1 : 0, since) as { id: string; location: string } | undefined);
}

/**
 * `jobs.apply_url` is the posting on its employer's own board when `url` is another site's page for it, and `apply_questions`
 * how many questions its form requires beyond the usual fields, both when known. A database made before them gets the columns
 * empty; the next fetch that sees a posting again fills them in.
 */
function addApplyUrl(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(jobs)').all() as unknown as { name: string }[];
  if (columns.some((c) => c.name === 'apply_url')) return;
  db.exec('ALTER TABLE jobs ADD COLUMN apply_url TEXT');
  db.exec('ALTER TABLE jobs ADD COLUMN apply_questions INTEGER');
}

/**
 * `jobs.applied_at` is when `status <id> applied` first ran; `outcome --silent` counts from it. A database made before it
 * gets the column empty, with no row changed: its applications fall back to their evaluation date.
 */
function addAppliedAt(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(jobs)').all() as unknown as { name: string }[];
  if (!columns.some((c) => c.name === 'applied_at')) db.exec('ALTER TABLE jobs ADD COLUMN applied_at TEXT');
}

/**
 * `jobs.flags` holds what the integrity check in guard.ts found, joined with "; " ('' when nothing). A database made before
 * it gets the column, and its stored postings get the check once, so none reaches triage unchecked.
 */
function addFlags(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(jobs)').all() as unknown as { name: string }[];
  if (columns.some((c) => c.name === 'flags')) return;
  db.exec('BEGIN');
  try {
    db.exec(`ALTER TABLE jobs ADD COLUMN flags TEXT NOT NULL DEFAULT ''`);
    const rows = db.prepare('SELECT id, company, title, location, description, salary FROM jobs').all() as unknown as (PostingText & { id: string })[];
    const update = db.prepare('UPDATE jobs SET company = ?, title = ?, location = ?, description = ?, salary = ?, flags = ? WHERE id = ?');
    for (const r of rows) {
      const { job, flags } = guard(r);
      update.run(job.company, job.title, job.location, job.description, job.salary, flags.join('; '), r.id);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
