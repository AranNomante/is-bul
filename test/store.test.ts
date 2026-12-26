import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDb } from '../src/db.ts';
import { logFetch, removeDropped, storeJobs } from '../src/store.ts';
import type { Config, RawJob } from '../src/types.ts';

const config = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8')) as Config;
const TS = '2026-12-01T00:00:00.000Z';

const job = (externalId: string, over: Partial<RawJob> = {}): RawJob => ({
  source: 'remotive', externalId, company: 'Acme', title: 'Backend Engineer', location: 'Worldwide', remote: true,
  url: `https://example.com/${externalId}`, description: 'Build APIs.', salary: null, postedAt: null, ...over,
});

const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all().map((r) => ({ ...r }));

function withFile(run: (file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-store-'));
  try {
    run(join(dir, 'test.db'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('storeJobs stores what the pre-filter keeps, merges a twin into the first row and logs the fetch', () => {
  const db = openDb(':memory:');
  const added = storeJobs(db, config, 'remotive', [
    job('1', { location: 'Istanbul' }),
    job('2', { location: 'Ankara' }),
    job('3', { title: 'Office Coordinator' }),
  ], TS);
  assert.equal(added, 1);
  assert.deepEqual(rows(db, 'SELECT id, location, status, lane_hint FROM jobs'), [{ id: 'remotive:1', location: 'Istanbul; Ankara', status: 'new', lane_hint: 'core' }]);
  assert.deepEqual(rows(db, 'SELECT * FROM fetch_log'), [{ source_key: 'remotive', last_run: TS }]);
  logFetch(db, 'remotive', '2026-12-02T00:00:00.000Z');
  assert.deepEqual(rows(db, 'SELECT * FROM fetch_log'), [{ source_key: 'remotive', last_run: '2026-12-02T00:00:00.000Z' }]);
});

test('storeJobs keeps postings of unnamed employers apart, and C++ apart from C#', () => {
  const db = openDb(':memory:');
  const unnamed = ['Gizli Firma', 'Gizli Şirket', 'Unknown', ''].flatMap((company, i) => [job(`${i}a`, { company }), job(`${i}b`, { company })]);
  assert.equal(storeJobs(db, config, 'x', unnamed, TS), 8);
  assert.equal(storeJobs(db, config, 'x', [job('c1', { title: 'Backend Engineer (C++)' }), job('c2', { title: 'Backend Engineer (C#)' }), job('c3', { title: 'Backend Engineer - C#' })], TS), 2);
});

test('storeJobs sends a filled-in description back to triage unless the owner acted on the posting', () => {
  const db = openDb(':memory:');
  storeJobs(db, config, 'x', [job('1'), job('2', { title: 'Data Engineer' })], TS);
  db.exec(`UPDATE jobs SET status = 'evaluated' WHERE id = 'remotive:1'; UPDATE jobs SET status = 'applied' WHERE id = 'remotive:2'`);
  const longer = 'Build APIs.\n\nIn Go.';
  storeJobs(db, config, 'x', [job('1', { description: longer }), job('2', { title: 'Data Engineer', description: longer })], TS);
  assert.deepEqual(rows(db, 'SELECT status, description FROM jobs ORDER BY id'), [{ status: 'new', description: longer }, { status: 'applied', description: longer }]);
});

test('a stored posting whose full text rules it out gets that text, so removeDropped deletes it', () => {
  const db = openDb(':memory:');
  const strict = { ...config, skipForeignPermits: true };
  storeJobs(db, strict, 'x', [job('1')], TS);
  storeJobs(db, strict, 'x', [job('1', { description: 'Build APIs.\n\nYou must be authorized to work in the US.' }), job('2', { description: 'US citizenship required.' })], TS);
  assert.deepEqual(rows(db, 'SELECT id FROM jobs'), [{ id: 'remotive:1' }]);
  assert.match(removeDropped(db, strict, () => false, new Set()), /1 permit/);
  assert.deepEqual(rows(db, 'SELECT id FROM jobs'), []);
});

test('a merged row is on-site only when all its postings are, so a remote one is not deleted with an on-site twin', () => {
  const db = openDb(':memory:');
  const c = { ...config, onsiteCities: ['izmir'] };
  const twins = (a: boolean | null, b: boolean | null) => {
    db.exec('DELETE FROM jobs');
    storeJobs(db, c, 'x', [job('1', { location: 'Türkiye', remote: a }), job('2', { location: 'Istanbul', remote: b })], TS);
    return [rows(db, 'SELECT remote FROM jobs')[0]?.remote, removeDropped(db, c, () => false, new Set())];
  };
  assert.deepEqual(twins(false, true), [1, '']);
  assert.deepEqual(twins(true, null), [1, '']);
  assert.deepEqual(twins(false, null), [null, '']);
  assert.deepEqual(twins(null, true), [1, '']);
});

test("a web search result takes the full text of the same posting from a source, and no other posting takes a twin's", () => {
  const db = openDb(':memory:');
  const text = 'Build APIs in Node.js for a team of ten.';
  storeJobs(db, config, 'x', [job('1', { source: 'websearch', description: 'Snippet' }), job('2', { title: 'Data Engineer', description: 'Short' })], TS);
  db.exec("UPDATE jobs SET status = 'evaluated'");
  storeJobs(db, config, 'x', [job('3', { description: text }), job('4', { title: 'Data Engineer', description: text })], TS);
  assert.deepEqual(rows(db, 'SELECT id, status, description FROM jobs ORDER BY id'), [
    { id: 'remotive:2', status: 'evaluated', description: 'Short' }, { id: 'websearch:1', status: 'new', description: text },
  ]);
});

test('removeDropped deletes only what the owner has not acted on, and moves a posting to its new lane', () => {
  const db = openDb(':memory:');
  const names = ['new', 'evaluated', 'saved', 'folder', 'event'];
  storeJobs(db, config, 'x', [...names.map((n) => job(n, { company: `Blockedco ${n}` })), job('moved')], TS);
  db.exec(`UPDATE jobs SET company = 'Blockedco' WHERE id != 'remotive:moved'; UPDATE jobs SET lane_hint = 'easy' WHERE id = 'remotive:moved';
    UPDATE jobs SET status = 'evaluated' WHERE id = 'remotive:evaluated'; UPDATE jobs SET status = 'saved' WHERE id = 'remotive:saved';
    INSERT INTO events (job_id, kind, date, created_at) VALUES ('remotive:event', 'other', '2026-12-01', '')`);
  const said = removeDropped(db, { ...config, blockedCompanies: [{ name: 'Blockedco', reason: '' }] }, (id) => id === 'remotive:folder', new Set());
  assert.equal(said, ' Moved to another lane: 1. Removed from the database: 2 blocked.');
  assert.deepEqual(rows(db, 'SELECT id FROM jobs ORDER BY id').map((r) => r.id), ['remotive:event', 'remotive:folder', 'remotive:moved', 'remotive:saved']);
});

test("an old posting stays while its company's own board lists it, and goes once it has been off the board too long", () => {
  const db = openDb(':memory:');
  const now = new Date().toISOString();
  const old = { source: 'ashby', postedAt: '2021-01-01T00:00:00.000Z' } as const;
  assert.equal(storeJobs(db, config, 'x', [job('acme:open', old), job('beta:gone', { ...old, company: 'Beta' })], now), 2);
  const lastSeen = db.prepare(`UPDATE jobs SET status = 'evaluated', last_seen = ? WHERE id = 'ashby:beta:gone'`);
  const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  lastSeen.run(daysAgo(8));
  // A refusal (403) starts the interval like a fetch does, but the board was not read.
  logFetch(db, 'ashby:beta', now);
  assert.equal(removeDropped(db, config, () => false, new Set(['ashby:acme'])), '', 'the board was not read');
  const read = new Set(['ashby:acme', 'ashby:beta']);
  lastSeen.run(daysAgo(6));
  assert.equal(removeDropped(db, config, () => false, read), '');
  lastSeen.run(daysAgo(8));
  assert.match(removeDropped(db, config, () => false, read), /1 stale/);
  assert.deepEqual(rows(db, 'SELECT id FROM jobs'), [{ id: 'ashby:acme:open' }]);
});

test('removeDropped keeps every title when excludeTitles is empty', () => {
  const db = openDb(':memory:');
  storeJobs(db, config, 'x', [job('1', { title: 'Backend Engineer (Remote)' }), job('2', { title: 'Backend Engineer - Payments' })], TS);
  assert.equal(removeDropped(db, { ...config, excludeTitles: [] }, () => false, new Set()), '');
});

test('openDb waits for another command that is writing', () => {
  withFile((file) => {
    const db = openDb(file);
    assert.equal(Object.values(db.prepare('PRAGMA busy_timeout').get() as object)[0], 5000);
    db.close();
  });
});

test('openDb makes the keys of stored C++ and C# titles again, once', () => {
  withFile((file) => {
    let db = openDb(file);
    storeJobs(db, config, 'x', [job('1', { title: 'Backend Engineer (C++)' })], TS);
    db.exec(`UPDATE jobs SET dedupe_key = 'acme:backend-engineer-c'; PRAGMA user_version = 0`);
    db.close();
    db = openDb(file);
    assert.deepEqual(rows(db, 'SELECT dedupe_key FROM jobs'), [{ dedupe_key: 'acme:backend-engineer-c-plus-plus' }]);
    db.close();
  });
});

test('a scored posting its board still lists stays when the title filter no longer takes it, and goes when it no longer fits', () => {
  const open = job('acme:open', { source: 'ashby' });
  const german = job('acme:german', { source: 'ashby', title: 'Customer Support Specialist (German)' });
  const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  const read = new Set(['ashby:acme']);
  const db = openDb(':memory:');
  assert.equal(storeJobs(db, { ...config, languages: ['english', 'german'] }, 'ashby:acme', [open, german], daysAgo(9)), 2);
  db.exec("UPDATE jobs SET status = 'evaluated'");
  const narrower = { ...config, excludeTitles: ['backend'], languages: ['english'] };
  storeJobs(db, narrower, 'ashby:acme', [open, german], daysAgo(0));
  assert.equal(removeDropped(db, narrower, () => false, read), '');

  const strict = { ...config, onsiteCities: ['Izmir'], skipForeignPermits: true };
  const changes: Partial<RawJob>[] = [
    { location: 'Remote, United States' },
    { location: 'Istanbul, Turkey', remote: false },
    { description: 'You must have the right to work in the UK.' },
    { description: 'The first step is an AI interview.' },
  ];
  for (const change of changes) {
    const db = openDb(':memory:');
    storeJobs(db, strict, 'ashby:acme', [open], daysAgo(9));
    db.exec("UPDATE jobs SET status = 'evaluated'");
    storeJobs(db, strict, 'ashby:acme', [{ ...open, ...change }], daysAgo(0));
    assert.match(removeDropped(db, strict, () => false, read), /1 stale/, JSON.stringify(change));
  }
});
