import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDb } from '../src/db.ts';
import { saveEvaluations } from '../src/evals.ts';

const TS = '2026-12-12T10:00:00.000Z';

function withDb(run: (db: DatabaseSync) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-evals-'));
  const db = openDb(join(dir, 'test.db'));
  try {
    db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance,
      first_seen, last_seen) VALUES ('hn:1', 'hn', 'Acme', 'Backend Engineer', 'Remote', 'https://acme.example', 'Go.', 'k', 'core', 0, 't', 't')`).run();
    run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const evaluation = (score: number, verdict: string) => ({
  id: 'hn:1',
  lane: 'core',
  score,
  remote: 'eligible',
  remoteEvidence: 'Remote (EMEA)',
  requirements: [{ req: 'Go', status: 'met', critical: true, note: 'Five years' }],
  verdict,
  summary: 'Fits.',
});

const row = (db: DatabaseSync) =>
  db.prepare('SELECT score, verdict, kind, triage_score, triage_verdict FROM evaluations WHERE job_id = ?').get('hn:1');

test('saveEvaluations stores a triage, and a check keeps the triage it replaces', () => {
  withDb((db) => {
    assert.deepEqual(saveEvaluations(db, [evaluation(72, 'apply')], false, TS), { saved: 1, ids: ['hn:1'], errors: [] });
    assert.deepEqual({ ...row(db) }, { score: 72, verdict: 'apply', kind: 'triage', triage_score: null, triage_verdict: null });
    assert.equal((db.prepare('SELECT status FROM jobs').get() as { status: string }).status, 'evaluated');

    saveEvaluations(db, [evaluation(55, 'maybe')], true, TS);
    assert.deepEqual({ ...row(db) }, { score: 55, verdict: 'maybe', kind: 'check', triage_score: 72, triage_verdict: 'apply' });
    // A second check keeps the first triage.
    saveEvaluations(db, [evaluation(60, 'maybe')], true, TS);
    assert.deepEqual({ ...row(db) }, { score: 60, verdict: 'maybe', kind: 'check', triage_score: 72, triage_verdict: 'apply' });
  });
});

test('saveEvaluations rejects an evaluation for a posting outside its batch', () => {
  withDb((db) => {
    const r = saveEvaluations(db, [evaluation(90, 'apply')], false, TS, new Set(['hn:2']));
    assert.deepEqual(r, { saved: 0, ids: [], errors: ['#0 hn:1: not in its batch'] });
    assert.equal(saveEvaluations(db, [evaluation(90, 'apply')], false, TS, new Set(['hn:1'])).saved, 1);
  });
});

test('saveEvaluations never lets a triage replace a check, and rejects bad entries but saves the rest', () => {
  withDb((db) => {
    saveEvaluations(db, [evaluation(58, 'maybe')], true, TS);
    const r = saveEvaluations(db, [evaluation(90, 'apply'), { ...evaluation(10, 'skip'), id: 'hn:404' }, { id: 'hn:1' }], false, TS);
    assert.equal(r.saved, 0);
    assert.deepEqual(r.errors, [
      '#0 hn:1: has a detailed check, which a triage does not replace',
      '#1 hn:404: no such posting',
      '#2 hn:1: lane must be core|diploma|easy',
    ]);
    assert.deepEqual({ ...row(db) }, { score: 58, verdict: 'maybe', kind: 'check', triage_score: null, triage_verdict: null });
  });
});

test('openDb adds the evaluation kind columns to an older database, and a check of an old row keeps no triage score', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-evals-'));
  const file = join(dir, 'old.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE evaluations (job_id TEXT PRIMARY KEY, lane TEXT NOT NULL, score INTEGER NOT NULL, remote TEXT NOT NULL,
      remote_evidence TEXT NOT NULL, requirements TEXT NOT NULL, verdict TEXT NOT NULL, summary TEXT NOT NULL, evaluated_at TEXT NOT NULL)`);
    old.exec(`INSERT INTO evaluations VALUES ('hn:1', 'core', 72, 'eligible', 'Remote', '[]', 'apply', 'Fits.', 't')`);
    old.close();
    const db = openDb(file);
    db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance,
      first_seen, last_seen) VALUES ('hn:1', 'hn', 'Acme', 'Backend Engineer', 'Remote', 'https://acme.example', 'Go.', 'k', 'core', 0, 't', 't')`).run();
    assert.deepEqual({ ...row(db) }, { score: 72, verdict: 'apply', kind: null, triage_score: null, triage_verdict: null });
    saveEvaluations(db, [evaluation(50, 'maybe')], true, TS);
    // The old row may itself have been a check: its score is not taken for a triage.
    assert.deepEqual({ ...row(db) }, { score: 50, verdict: 'maybe', kind: 'check', triage_score: null, triage_verdict: null });
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
