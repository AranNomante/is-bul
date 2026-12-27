import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MAX_AGE_DAYS } from './filter.ts';
import { guard, type PostingText } from './guard.ts';
import { closedByAlive, dedupeKey } from './text.ts';
import { transaction } from './transaction.ts';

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
  // When `status <id> applied` first ran; `outcome --silent` counts from it, or from the evaluation date where it is empty.
  addColumns(db, 'jobs', { applied_at: 'TEXT' });
  // The posting on its employer's own board when `url` is another site's page for it, and how many questions its form requires
  // beyond the usual fields, both when known; the next fetch that sees a posting again fills them in.
  addColumns(db, 'jobs', { apply_url: 'TEXT', apply_questions: 'INTEGER' });
  // `kind` is `triage` or `check` (`save-evals --check`), empty when unknown. When a check replaces a triage, the other two keep the
  // triage's, so `stats` can compare them.
  addColumns(db, 'evaluations', { kind: 'TEXT', triage_score: 'INTEGER', triage_verdict: 'TEXT' });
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

const columnsOf = (db: DatabaseSync, table: string): string[] => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

/** Adds the columns a database made before them lacks, each one checked, so an upgrade stopped halfway goes on; they start empty, no row changed. */
function addColumns(db: DatabaseSync, table: string, columns: Record<string, string>): void {
  const have = columnsOf(db, table);
  for (const [name, type] of Object.entries(columns)) if (!have.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

/**
 * The stored posting a new one repeats (same `dedupeKey`: company and title), in any source or city: the first one seen. A
 * closed posting is no twin, nor is one no source has shown for MAX_AGE_DAYS, so a role opened again comes back as a new posting. With `employerPage` (the new one
 * links to the employer's own board), a Himalayas posting the owner has not acted on is no twin either: Himalayas' API terms
 * forbid putting a direct link on its jobs, so the employer's posting gets its own row. A posting without its employer's name
 * has no twin. One the owner closed is still the twin of a copy published before it was stored (`postedAt`): that is the same
 * closed posting from another source.
 */
export function twinLookup(db: DatabaseSync, now = Date.now()): (key: string, employerPage?: boolean, postedAt?: string | null) => { id: string; location: string } | undefined {
  const q = db.prepare(`SELECT id, location FROM jobs WHERE dedupe_key = ?1 AND status != 'closed' AND last_seen > ?3
      AND NOT (?2 AND source = 'himalayas' AND status IN ('new', 'evaluated'))
    ORDER BY first_seen, id LIMIT 1`);
  const closed = db.prepare("SELECT id, location, notes FROM jobs WHERE dedupe_key = ? AND status = 'closed' AND last_seen > ? AND first_seen >= ? ORDER BY first_seen, id");
  const since = new Date(now - MAX_AGE_DAYS * 86_400_000).toISOString();
  return (key, employerPage = false, postedAt = null) => {
    if (UNNAMED.test(key)) return undefined;
    const twin = q.get(key, employerPage ? 1 : 0, since) as { id: string; location: string } | undefined;
    if (twin || !postedAt) return twin;
    return (closed.all(key, since, postedAt) as { id: string; location: string; notes: string }[]).find((r) => !closedByAlive(r.notes));
  };
}

/**
 * `jobs.flags` holds what the integrity check in guard.ts found, joined with "; " ('' when nothing). A database made before
 * it gets the column, and its stored postings get the check once, so none reaches triage unchecked.
 */
function addFlags(db: DatabaseSync): void {
  if (columnsOf(db, 'jobs').includes('flags')) return;
  transaction(db, () => {
    db.exec(`ALTER TABLE jobs ADD COLUMN flags TEXT NOT NULL DEFAULT ''`);
    const rows = db.prepare('SELECT id, company, title, location, description, salary FROM jobs').all() as unknown as (PostingText & { id: string })[];
    const update = db.prepare('UPDATE jobs SET company = ?, title = ?, location = ?, description = ?, salary = ?, flags = ? WHERE id = ?');
    for (const r of rows) {
      const { job, flags } = guard(r);
      update.run(job.company, job.title, job.location, job.description, job.salary, flags.join('; '), r.id);
    }
  });
}
