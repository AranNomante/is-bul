import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../src/db.ts';
import { evalRows, GOOD_FIT_SCORE, normalizeReq, rankGaps } from '../src/upskill.ts';

const req = (text: string, status: string, critical = false) => ({ req: text, status, critical, note: '' });
const row = (score: number, ...requirements: ReturnType<typeof req>[]) => ({ score, requirements: JSON.stringify(requirements) });

test('normalizeReq lowercases, trims and collapses whitespace', () => {
  assert.equal(normalizeReq('  Kubernetes,\n  production   USE '), 'kubernetes, production use');
});

test('rankGaps counts missing requirements per posting, good fit first, then critical, then overall', () => {
  const rows = [
    row(80, req('Kubernetes', 'missing'), req('Go', 'missing', true), req('Node.js', 'met', true)),
    row(55, req('kubernetes ', 'missing', true), req('GO', 'partial', true), req('Kubernetes', 'missing')),
    row(45, req('Rust', 'missing', true)),
    row(30, req('Go', 'missing', true), req('Rust', 'missing', true), req('Terraform', 'missing')),
    row(10, req('Terraform', 'missing'), req('Terraform', 'missing')),
  ];
  assert.deepEqual(rankGaps(rows), [
    { req: 'kubernetes', good: 2, critical: 1, total: 2 },
    { req: 'go', good: 1, critical: 1, total: 2 },
    { req: 'rust', good: 1, critical: 1, total: 2 },
    { req: 'terraform', good: 0, critical: 0, total: 2 },
  ]);
  assert.deepEqual(rankGaps(rows, 45, 'partial'), [{ req: 'go', good: 1, critical: 1, total: 1 }]);
  assert.equal(GOOD_FIT_SCORE, 45);
});

test('rankGaps takes the floor as given', () => {
  const rows = [row(80, req('Go', 'missing')), row(60, req('Rust', 'missing', true)), row(60, req('Rust', 'missing'))];
  assert.deepEqual(rankGaps(rows, 70).map((g) => [g.req, g.good, g.critical]), [['go', 1, 0], ['rust', 0, 0]]);
  assert.deepEqual(rankGaps(rows, 0).map((g) => [g.req, g.good, g.critical]), [['rust', 2, 1], ['go', 1, 0]]);
  assert.deepEqual(rankGaps([]), []);
});

test('evalRows reads score and requirements without writing', () => {
  const db = openDb(':memory:');
  db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, status, first_seen, last_seen)
    VALUES ('a', 'hn', 'Acme', 'Backend', 'Remote', 'https://acme.com', 'Go.', 'a', 'core', 0, 'evaluated', 't', 't')`).run();
  const requirements = JSON.stringify([req('Go', 'missing', true)]);
  db.prepare(`INSERT INTO evaluations (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at)
    VALUES ('a', 'core', 58, 'eligible', '', ?, 'maybe', 's', 't')`).run(requirements);
  const rows = evalRows(db);
  assert.deepEqual(rows, [{ score: 58, requirements }]);
  assert.deepEqual(rankGaps(rows), [{ req: 'go', good: 1, critical: 1, total: 1 }]);
  assert.deepEqual({ ...db.prepare('SELECT status FROM jobs').get() }, { status: 'evaluated' });
});
