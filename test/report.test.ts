import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDb } from '../src/db.ts';
import { byWeek, cvKind, escapeHtml, histogram, orderStatuses, renderDashboard, replies, replyVerdict, reportData, STATUSES, weekStart } from '../src/report.ts';

test('escapeHtml escapes markup characters and nothing else', () => {
  assert.equal(escapeHtml(`<script>alert("x")</script> & 'y'`), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;');
  assert.equal(escapeHtml('plain text 123'), 'plain text 123');
});

test('weekStart gives the Monday of the week, UTC', () => {
  assert.equal(weekStart('2026-12-09T08:00:00.000Z'), '2026-12-07'); // Wednesday
  assert.equal(weekStart('2026-12-07'), '2026-12-07'); // Monday
  assert.equal(weekStart('2026-12-13T23:59:59Z'), '2026-12-07'); // Sunday
  assert.equal(weekStart('2027-01-01T00:00:00Z'), '2026-12-28'); // across the year
  assert.equal(weekStart('not a date'), null);
});

test('byWeek counts evaluations and averages scores per week, oldest first, skipping bad dates', () => {
  const rows = [
    { evaluatedAt: '2026-12-09T08:00:00Z', score: 80 },
    { evaluatedAt: '2026-12-01T08:00:00Z', score: 50 },
    { evaluatedAt: '2026-12-10T08:00:00Z', score: 61 },
    { evaluatedAt: '', score: 99 },
  ];
  assert.deepEqual(byWeek(rows), [
    { week: '2026-11-30', n: 1, avgScore: 50 },
    { week: '2026-12-07', n: 2, avgScore: 70.5 },
  ]);
  assert.deepEqual(byWeek([]), []);
});

test('orderStatuses follows the workflow, with closed in place and unknown statuses last', () => {
  const counts = [
    { name: 'closed', n: 1 },
    { name: 'weird', n: 4 },
    { name: 'applied', n: 2 },
    { name: 'new', n: 9 },
    { name: 'another', n: 1 },
  ];
  assert.deepEqual(orderStatuses(counts).map((c) => c.name), ['new', 'applied', 'closed', 'another', 'weird']);
  assert.deepEqual(STATUSES.slice(0, 3), ['new', 'evaluated', 'saved']);
  assert.ok(STATUSES.includes('closed'));
});

test('histogram puts 100 in the last bucket', () => {
  assert.deepEqual(histogram([0, 9, 10, 55, 89, 90, 100]), [2, 1, 0, 0, 0, 1, 0, 0, 1, 2]);
});

test('renderDashboard shows every section and escapes text from the database', () => {
  const html = renderDashboard(
    {
      total: 7,
      byStatus: [{ name: 'new', n: 5 }, { name: '<script>alert(1)</script>', n: 2 }],
      bySource: [{ name: 'hn', n: 7 }],
      byLane: [{ lane: 'core', postings: 7, apply: 1, maybe: 2, skip: 0 }],
      histogram: [0, 0, 0, 0, 1, 0, 0, 2, 0, 0],
      byWeek: [{ week: '2026-12-07', n: 3, avgScore: 70.5 }],
      replies: { sent: 2, answered: 1, groups: [{ name: 'Source', rows: [{ name: '<script>x</script>', sent: 2, positive: 1, rejected: 0 }] }] },
    },
    '2026-12-09',
  );
  for (const heading of ['Funnel by status', 'What came of the applications', 'By source', 'By lane', 'Score histogram', 'Scores over time']) assert.match(html, new RegExp(heading));
  assert.match(html, /Generated 2026-12-09 from 7 postings/);
  assert.match(html, /<svg /);
  assert.ok(!html.includes('<script'), 'no script element, escaped or not');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!/src=|href=|@import|url\(/.test(html), 'no external file');
});

test('renderDashboard copes with an empty database', () => {
  const html = renderDashboard({ total: 0, byStatus: [], bySource: [], byLane: [], histogram: histogram([]), byWeek: [], replies: replies([]) }, '2026-12-09');
  assert.match(html, /from 0 postings/);
  assert.match(html, /No evaluations yet/);
});

test('reportData reads statuses, sources, lanes, scores and weeks from a database without writing to it', () => {
  const db = openDb(':memory:');
  const job = db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, status, first_seen, last_seen)
    VALUES (?, ?, 'Acme', ?, 'Remote', 'https://acme.com', 'Node.js.', ?, ?, 0, ?, '2026-10-01T08:00:00.000Z', '2026-10-01T08:00:00.000Z')`);
  job.run('a', 'hn', '<script>alert(1)</script> Engineer', 'a', 'core', 'applied');
  job.run('b', 'hn', 'Backend', 'b', 'easy', 'closed');
  job.run('c', 'greenhouse', 'Data', 'c', 'easy', 'new');
  const ev = db.prepare(`INSERT INTO evaluations (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at)
    VALUES (?, ?, ?, 'eligible', '', '[]', ?, '', ?)`);
  ev.run('a', 'core', 85, 'apply', '2026-12-08T10:00:00Z');
  ev.run('b', 'diploma', 40, 'skip', '2026-12-01T10:00:00Z');
  const before = db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as { n: number };

  const data = reportData(db);
  assert.equal(data.total, 3);
  assert.deepEqual(data.byStatus.map((c) => c.name), ['new', 'applied', 'closed']);
  assert.deepEqual(data.bySource, [{ name: 'hn', n: 2 }, { name: 'greenhouse', n: 1 }]);
  assert.deepEqual(data.byLane, [
    { lane: 'core', postings: 1, apply: 1, maybe: 0, skip: 0 },
    { lane: 'diploma', postings: 1, apply: 0, maybe: 0, skip: 1 },
    { lane: 'easy', postings: 1, apply: 0, maybe: 0, skip: 0 },
  ]);
  assert.equal(data.histogram[8], 1);
  assert.equal(data.histogram[4], 1);
  assert.deepEqual(data.byWeek.map((w) => w.week), ['2026-11-30', '2026-12-07']);
  assert.ok(!renderDashboard(data, '2026-12-09').includes('Engineer'), 'posting titles are not on the page');
  assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM jobs').get(), before);
});

test('cvKind tells a copy of the general CV, today\'s or an older one, from a tailored CV', () => {
  const root = mkdtempSync(join(tmpdir(), 'isbul-cv-'));
  const folder = (name: string, files: Record<string, string>) => {
    mkdirSync(join(root, name));
    for (const [f, text] of Object.entries(files)) writeFileSync(join(root, name, f), text);
    return join(root, name);
  };
  try {
    assert.equal(cvKind(folder('today', { 'cv.md': 'general' }), ['general']), 'general');
    assert.equal(cvKind(folder('older', { 'cv.md': 'last month', 'answers.md': '' }), ['general']), 'general');
    assert.equal(cvKind(folder('tailored', { 'cv.md': 'for Acme', 'notes.md': '' }), ['general']), 'tailored');
    assert.equal(cvKind(folder('empty', {}), ['general']), 'unknown');
    assert.equal(cvKind(join(root, 'none')), 'unknown');
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('replies counts each application once per group, a positive answer before a rejection', () => {
  const sent = { source: 'hn', lane: 'core', score: 80, remote: 'eligible', age: 1, cv: 'general' as const, events: [] as string[] };
  const r = replies([
    { ...sent, events: ['reply', 'rejection'] },
    { ...sent, age: 3, events: ['followup_sent'] },
    { ...sent, source: 'ashby', age: 15, score: 79, events: ['rejection'] },
    { ...sent, source: 'ashby', age: null, score: null },
  ]);
  assert.equal(r.sent, 4);
  assert.equal(r.answered, 2);
  const rows = (name: string) => r.groups.find((g) => g.name === name)?.rows;
  assert.deepEqual(rows('Source'), [
    { name: 'ashby', sent: 2, positive: 0, rejected: 1 },
    { name: 'hn', sent: 2, positive: 1, rejected: 0 },
  ]);
  assert.deepEqual(rows('Posting age when sent')?.map((x) => [x.name, x.sent]), [['0-3 days', 2], ['15 days or more', 1], ['unknown', 1]]);
  assert.match(replyVerdict(r), /2 of 4 applications answered: too few/);
  assert.equal(replyVerdict({ ...r, sent: 40, answered: 10 }), '10 of 40 applications answered');
});

test('reportData reads the applications with their events, age and CV', () => {
  const db = openDb(':memory:');
  const job = db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, status, first_seen, last_seen, posted_at, applied_at)
    VALUES (?, 'hn', 'Acme', 'Backend', 'Remote', 'https://acme.example', '', ?, 'core', 0, ?, '2026-12-01', '2026-12-01', ?, ?)`);
  job.run('a', 'a', 'applied', '2026-12-01T08:00:00Z', '2026-12-03T20:00:00Z');
  job.run('b', 'b', 'rejected', '2026-12-01T08:00:00Z', null);
  job.run('c', 'c', 'skipped', null, null);
  db.prepare("INSERT INTO events (job_id, kind, date, created_at) VALUES ('b', 'rejection', '2026-12-05', '')").run();
  const { replies: r } = reportData(db, (id) => (id === 'a' ? 'tailored' : 'general'));
  assert.equal(r.sent, 2);
  assert.equal(r.answered, 1);
  assert.deepEqual(r.groups.find((g) => g.name === 'Posting age when sent')?.rows.map((x) => x.name), ['0-3 days', 'unknown']);
  assert.deepEqual(r.groups.find((g) => g.name === 'CV')?.rows.map((x) => [x.name, x.rejected]), [['general', 1], ['tailored', 0]]);
  // A status set by hand, with no event recorded, is an answer too.
  job.run('d', 'd', 'rejected', null, null);
  job.run('e', 'e', 'interview', null, null);
  job.run('f', 'f', 'offer', null, null);
  assert.deepEqual(reportData(db).replies.groups.find((g) => g.name === 'Source')?.rows, [{ name: 'hn', sent: 5, positive: 2, rejected: 2 }]);
});
