import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDb } from '../src/db.ts';
import { AGE_DAYS, FRESH_POINTS, formLabel, listTable, ORDER, shortSummary } from '../src/list.ts';

const row = { id: 'hn:1', source: 'hn', company: 'Acme', title: 'Backend | Platform', url: 'https://acme.example', direct: 1, apply_questions: null, status: 'evaluated', lane: 'core', score: 80, remote: 'eligible', verdict: 'apply', summary: 'Fits.\nNo gaps.', posted: '2026-12-01', age_days: 14, last_seen: '' };

test('listTable numbers the rows, escapes pipes, links each posting and marks the new and the old ones', () => {
  assert.equal(
    listTable([row, { ...row, id: 'hn:2', title: 'Backend [EMEA]', url: 'https://acme.example/jobs/1 (new)', apply_questions: 2, score: 70, age_days: 22 }, { ...row, id: 'hn:3', age_days: 3, applied_before: { times: 2, last: '2026-12-15' } }, { ...row, id: 'hn:4', applied_before: { times: 1, last: null } }]),
    [
      '| # | Score | Verdict | Posting | Form | Remote | Age | Summary | Id |',
      '|---|---|---|---|---|---|---|---|---|',
      '| 1 | 80 | apply | [Acme - Backend \\| Platform](https://acme.example) | direct | eligible | 14d | Fits. No gaps. | hn:1 |',
      '| 2 | 70 | apply | [Acme - Backend \\[EMEA\\]](https://acme.example/jobs/1%20%28new%29) | 2 questions | eligible | 22d (old) | Fits. No gaps. | hn:2 |',
      '| 3 | 80 | apply | [Acme - Backend \\| Platform](https://acme.example) (applied here 2x, last 2026-12-15) | direct | eligible | 3d (new) | Fits. No gaps. | hn:3 |',
      '| 4 | 80 | apply | [Acme - Backend \\| Platform](https://acme.example) (applied here 1x) | direct | eligible | 14d | Fits. No gaps. | hn:4 |',
    ].join('\n'),
  );
});

test('formLabel says what applying takes', () => {
  assert.equal(formLabel({ source: 'freehire', direct: 0, apply_questions: 3 }), 'your link');
  assert.equal(formLabel({ source: 'freehire', direct: 1, apply_questions: 0 }), '0 questions');
  assert.equal(formLabel({ source: 'freehire', direct: 1, apply_questions: 1 }), '1 question');
  assert.equal(formLabel({ source: 'ashby', direct: 1, apply_questions: null }), 'direct');
  assert.equal(formLabel({ source: 'kariyer', direct: 1, apply_questions: null }), 'email');
});

test('shortSummary keeps the warning after the first sentence, at most 300 characters', () => {
  assert.equal(shortSummary('Remote in Turkey.\nMonthly meetings in Istanbul.'), 'Remote in Turkey. Monthly meetings in Istanbul.');
  assert.equal(shortSummary('No full stop here'), 'No full stop here');
  const long = shortSummary(`${'word '.repeat(80)}end.`);
  assert.ok(long.length <= 300 && long.length > 290);
  assert.match(long, /\.\.\.$/);
});

test('FRESH_POINTS puts a new posting two keywords ahead and one of its first week one ahead', () => {
  const db = openDb(':memory:');
  const add = db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, first_seen, last_seen, posted_at)
    VALUES (?, 'hn', 'Acme', 'Backend', 'Remote', 'https://acme.example', '', ?, 'core', 0, ?, '', ?)`);
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  add.run('new', 'a', ago(0), ago(2));
  add.run('week', 'b', ago(0), ago(6));
  add.run('old', 'c', ago(0), ago(20));
  add.run('undated', 'd', ago(1), null);
  const rows = db.prepare(`SELECT j.id, ${FRESH_POINTS} AS points FROM jobs j ORDER BY j.id`).all().map((r) => [r.id, r.points]);
  assert.deepEqual(rows, [['new', 6], ['old', 0], ['undated', 6], ['week', 3]]);
});

test('ORDER compares ages in the whole days shown, so the next rule decides among equal ones', () => {
  const db = openDb(':memory:');
  const add = (id: string, hours: number, score: number, remote: string) => {
    const posted = new Date(Date.now() - hours * 3_600_000).toISOString();
    db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, first_seen, last_seen, posted_at)
      VALUES (?, 'hn', 'Acme', 'Backend', 'Remote', 'https://acme.example', '', ?, 'core', 0, '', '', ?)`).run(id, id, posted);
    db.prepare(`INSERT INTO evaluations (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at) VALUES (?, 'core', ?, ?, '', '[]', 'apply', 's', '')`).run(id, score, remote);
  };
  // 1 h to 23 h ago is two calendar days at any time of day but one age, 0 days.
  add('weak', 1, 40, 'eligible');
  add('strong', 23, 90, 'eligible');
  add('onsite', 22, 90, 'onsite_tr');
  add('older', 25, 95, 'eligible');
  const by = (order: string) => db.prepare(`SELECT j.id, COALESCE(j.posted_at, j.first_seen) AS posted, ${AGE_DAYS} AS age_days FROM jobs j JOIN evaluations e ON e.job_id = j.id ORDER BY ${order}`).all().map((r) => r.id);
  assert.deepEqual(by(ORDER.newest), ['onsite', 'strong', 'weak', 'older']);
  assert.deepEqual(by(ORDER.score), ['older', 'strong', 'onsite', 'weak']);
});
