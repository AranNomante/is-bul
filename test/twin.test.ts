import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDb, twinLookup } from '../src/db.ts';

function withDb(run: (db: ReturnType<typeof openDb>) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-twin-'));
  const db = openDb(join(dir, 'test.db'));
  try {
    run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const insert = (db: ReturnType<typeof openDb>, id: string, status: string, firstSeen: string, location = 'Istanbul') =>
  db
    .prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, status, first_seen, last_seen)
      VALUES (?, 'greenhouse', 'Acme', 'Backend Engineer', ?, 'https://x.y', '', 'acme:backend-engineer', 'core', 0, ?, ?, ?)`)
    .run(id, location, status, firstSeen, firstSeen);

test('twinLookup finds the first stored posting of the same role, in any source or city', () => {
  withDb((db) => {
    insert(db, 'greenhouse:acme:2', 'evaluated', '2026-12-02T00:00:00Z', 'Ankara');
    insert(db, 'greenhouse:acme:1', 'applied', '2026-12-01T00:00:00Z');
    assert.deepEqual({ ...twinLookup(db)('acme:backend-engineer') }, { id: 'greenhouse:acme:1', location: 'Istanbul' });
    assert.equal(twinLookup(db)('acme:frontend-engineer'), undefined);
  });
});

test('twinLookup skips a closed posting, so a role reposted after it closed comes back as new', () => {
  withDb((db) => {
    insert(db, 'greenhouse:acme:1', 'closed', '2026-11-01T00:00:00Z');
    assert.equal(twinLookup(db)('acme:backend-engineer'), undefined);
    insert(db, 'greenhouse:acme:2', 'new', '2026-12-01T00:00:00Z', 'Ankara');
    assert.deepEqual({ ...twinLookup(db)('acme:backend-engineer') }, { id: 'greenhouse:acme:2', location: 'Ankara' });
  });
});
