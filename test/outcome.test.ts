import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDb } from '../src/db.ts';
import { addEvent, eventProblem, followupDraft, isIsoDate, type Silent, silentApplications, writeFollowup } from '../src/outcome.ts';

const TODAY = '2026-12-09';

function addJob(db: DatabaseSync, id: string, status: string, appliedAt: string | null, source = 'hn'): void {
  db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance,
    status, first_seen, last_seen, applied_at) VALUES (?, ?, 'Acme', 'Backend Engineer', 'Remote', 'https://acme.com', 'Node.js.', ?, 'core', 0,
    ?, '2026-10-01T08:00:00.000Z', '2026-10-01T08:00:00.000Z', ?)`).run(id, source, id, status, appliedAt);
}

test('openDb adds the events table and jobs.applied_at to an older database without changing its rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-'));
  const file = join(dir, 'old.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE jobs (id TEXT PRIMARY KEY, source TEXT NOT NULL, company TEXT NOT NULL, title TEXT NOT NULL,
      location TEXT NOT NULL, remote INTEGER, url TEXT NOT NULL, description TEXT NOT NULL, salary TEXT, posted_at TEXT,
      dedupe_key TEXT NOT NULL, lane_hint TEXT NOT NULL, relevance INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new',
      notes TEXT NOT NULL DEFAULT '', first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, flags TEXT NOT NULL DEFAULT '')`);
    const insert = old.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint,
      relevance, status, notes, first_seen, last_seen) VALUES (?, 'hn', 'Acme', 'Backend Engineer', 'Remote', 'https://acme.com', ?, 'acme:backend-engineer', 'core', 0, ?, ?, 't', 't')`);
    insert.run('hn:1', 'Node.js and PostgreSQL.', 'applied', '2026-12-07 applied: no cover letter\n');
    insert.run('hn:2', 'Go and Kafka.', 'evaluated', '');
    const before = old.prepare('SELECT * FROM jobs ORDER BY id').all().map((r) => ({ ...r }));
    old.close();

    for (let i = 0; i < 2; i++) {
      const db = openDb(file);
      const columns = (db.prepare('PRAGMA table_info(events)').all() as unknown as { name: string }[]).map((c) => c.name);
      assert.deepEqual(columns, ['id', 'job_id', 'kind', 'date', 'notes', 'created_at']);
      const rows = db.prepare('SELECT * FROM jobs ORDER BY id').all().map((r) => ({ ...r }));
      // Every old column keeps its value; the new ones are empty.
      assert.deepEqual(rows, before.map((r) => ({ ...r, applied_at: null, apply_url: null, apply_questions: null })));
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('eventProblem accepts the six kinds and real YYYY-MM-DD dates only', () => {
  for (const kind of ['reply', 'rejection', 'interview', 'offer', 'followup_sent', 'outreach_sent', 'other']) assert.equal(eventProblem(kind, TODAY), null, kind);
  assert.match(eventProblem('applied', TODAY) ?? '', /^Kind must be one of/);
  assert.match(eventProblem('Reply', TODAY) ?? '', /^Kind must be one of/);
  for (const date of ['2026-02-30', '2026-13-01', '2026-12-9', '09.12.2026', '2026-12-09T10:00', '']) {
    assert.equal(isIsoDate(date), false, date);
    assert.match(eventProblem('reply', date) ?? '', /^Date must be/, date);
  }
  assert.equal(isIsoDate('2028-02-29'), true);
  assert.equal(eventProblem('rejection', TODAY, true), null);
  assert.match(eventProblem('reply', TODAY, true) ?? '', /--set-status works only with rejection, offer, interview/);
});

test('addEvent records an event and changes the status only with setStatus', () => {
  const db = openDb(':memory:');
  addJob(db, 'hn:1', 'applied', '2026-12-01T10:00:00.000Z');
  assert.deepEqual(addEvent(db, 'hn:1', 'rejection', '2026-12-08', 'form email'), { company: 'Acme', title: 'Backend Engineer', before: 'applied', after: 'applied' });
  assert.equal((db.prepare(`SELECT status FROM jobs WHERE id = 'hn:1'`).get() as { status: string }).status, 'applied');
  assert.deepEqual(addEvent(db, 'hn:1', 'offer', '2026-12-09', '', true).after, 'offer');
  assert.equal((db.prepare(`SELECT status FROM jobs WHERE id = 'hn:1'`).get() as { status: string }).status, 'offer');
  assert.throws(() => addEvent(db, 'hn:1', 'ghosted', TODAY, ''), /Kind must be one of/);
  assert.throws(() => addEvent(db, 'hn:1', 'reply', '2026-02-30', ''), /Date must be/);
  assert.throws(() => addEvent(db, 'hn:9', 'reply', TODAY, ''), /No posting with id hn:9/);
  const events = db.prepare('SELECT job_id, kind, date, notes FROM events ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual(events, [
    { job_id: 'hn:1', kind: 'rejection', date: '2026-12-08', notes: 'form email' },
    { job_id: 'hn:1', kind: 'offer', date: '2026-12-09', notes: '' },
  ]);
  db.close();
});

test('silentApplications lists applied postings with no event the given days or more after applying', () => {
  const db = openDb(':memory:');
  addJob(db, 'hn:old', 'applied', '2026-11-20T09:00:00.000Z'); // 19 days
  addJob(db, 'hn:edge', 'applied', new Date(2026, 10, 25, 0, 30).toISOString()); // 14 days, half an hour past midnight where the owner is
  addJob(db, 'hn:recent', 'applied', '2026-12-01T09:00:00.000Z'); // 8 days
  addJob(db, 'hn:replied', 'applied', '2026-11-01T09:00:00.000Z');
  addEvent(db, 'hn:replied', 'reply', '2026-11-05', '');
  addJob(db, 'hn:interview', 'interview', '2026-11-01T09:00:00.000Z');
  addJob(db, 'hn:saved', 'saved', null);
  // Marked applied before applied_at existed: the evaluation date stands in.
  addJob(db, 'hn:legacy', 'applied', null);
  db.prepare(`INSERT INTO evaluations (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at)
    VALUES ('hn:legacy', 'core', 80, 'eligible', '', '[]', 'apply', 's', '2026-11-10T12:00:00.000Z')`).run();

  const ids = (days: number) => silentApplications(db, days, TODAY).map((r) => r.id);
  assert.deepEqual(ids(14), ['hn:legacy', 'hn:old', 'hn:edge']);
  assert.deepEqual(ids(15), ['hn:legacy', 'hn:old']);
  assert.deepEqual(ids(7), ['hn:legacy', 'hn:old', 'hn:edge', 'hn:recent']);
  // A message to a person there is not an answer: the application still waits.
  addEvent(db, 'hn:old', 'outreach_sent', TODAY, '');
  const [legacy, old] = silentApplications(db, 14, TODAY);
  assert.deepEqual(legacy, { id: 'hn:legacy', source: 'hn', company: 'Acme', title: 'Backend Engineer', applied: '2026-11-10', estimated: true, days: 29 });
  assert.equal(old?.estimated, false);
  assert.equal(old?.days, 19);
  db.close();
});

const silentJob: Silent = { id: 'hn:1', source: 'hn', company: 'Acme', title: 'Backend Engineer', applied: '2026-11-20', estimated: false, days: 19 };
const contact = { name: 'Ada Lovelace', email: 'ada@example.com', phone: '', linkedin: 'linkedin.com/in/ada' };

test('writeFollowup writes nothing without the out folder and never overwrites a draft', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-'));
  try {
    const folder = join(dir, 'hn_1');
    assert.deepEqual(writeFollowup(silentJob, folder, contact), { file: join(folder, 'followup.md'), result: 'no-folder' });
    assert.equal(existsSync(folder), false);

    mkdirSync(folder);
    assert.equal(writeFollowup(silentJob, folder, contact).result, 'written');
    const draft = readFileSync(join(folder, 'followup.md'), 'utf8');
    assert.match(draft, /^To: \(the address/);
    assert.match(draft, /Subject: Following up on my application: Backend Engineer/);
    assert.match(draft, /Hello Acme team,/);
    assert.match(draft, /on 20 November 2026/);
    assert.match(draft, /Ada Lovelace\nada@example\.com · linkedin\.com\/in\/ada\n$/);

    writeFileSync(join(folder, 'followup.md'), 'edited by the owner');
    assert.equal(writeFollowup(silentJob, folder, contact).result, 'exists');
    assert.equal(readFileSync(join(folder, 'followup.md'), 'utf8'), 'edited by the owner');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeFollowup answers an email application in its thread, in Turkish for kariyer.net', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-'));
  try {
    mkdirSync(join(dir, 'kariyer_1'));
    writeFileSync(join(dir, 'kariyer_1', 'email.md'), 'To: ik@acme.com.tr\nSubject: Backend Engineer başvurusu (kariyer.net ilanı) – Ada\nAttach: Ada-CV.pdf\n\nMerhaba,\n');
    writeFollowup({ ...silentJob, id: 'kariyer:1', source: 'kariyer' }, join(dir, 'kariyer_1'), contact);
    const draft = readFileSync(join(dir, 'kariyer_1', 'followup.md'), 'utf8');
    assert.match(draft, /^To: ik@acme\.com\.tr\nSubject: Re: Backend Engineer başvurusu \(kariyer\.net ilanı\) – Ada\n/);
    assert.match(draft, /20 Kasım 2026 tarihinde Backend Engineer pozisyonuna başvurmuştum/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // Without contact details the signature keeps a name placeholder and drops the rest.
  assert.match(followupDraft(silentJob), /Best regards,\n\[your name\]\n\n$/);
});

test('eventProblem takes a day to come for an interview only', () => {
  assert.match(eventProblem('reply', '2999-01-01') ?? '', /not be in the future/);
  assert.equal(eventProblem('interview', '2999-01-01'), null);
});
