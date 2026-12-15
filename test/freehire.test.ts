import assert from 'node:assert/strict';
import { test } from 'node:test';
import { morePages, toRawJob } from '../src/sources/freehire.ts';
import { aliveRequest, judgeAlive } from '../src/sources/alive.ts';

test('a freehire posting in Turkey keeps its city and falls back to the freehire page', () => {
  const job = toRawJob({
    public_slug: 'backend-engineer-acme-ab12cd34',
    title: 'Backend Engineer',
    company: 'Acme',
    location: 'Kadıköy, Istanbul, Türkiye',
    url: '',
    description: '<p>Node.js</p><div style="display:none">hidden</div>',
    countries: ['tr'],
    posted_at: '2026-12-10T14:31:27Z',
    enrichment: { salary_min: 50000, salary_max: 70000, salary_currency: 'EUR' },
  });
  assert.equal(job.source, 'freehire');
  assert.equal(job.location, 'Kadıköy, Istanbul, Türkiye');
  assert.equal(job.url, 'https://freehire.me/jobs/backend-engineer-acme-ab12cd34');
  assert.equal(job.description, 'Node.js');
  assert.equal(job.salary, '50000–70000 EUR');
  assert.equal(job.remote, null);
  assert.equal(job.postedAt, '2026-12-10T14:31:27.000Z');
});

test('a freehire posting open to many countries names Turkey instead of the list', () => {
  const job = toRawJob({
    public_slug: 'x',
    title: 'Data Engineer',
    company: 'Acme',
    location: 'Albania, Algeria, Angola',
    url: 'https://job-boards.greenhouse.io/acme/jobs/1',
    work_mode: 'remote',
    countries: ['al', 'dz', 'ao', 'tr'],
  });
  assert.equal(job.location, "Albania, Algeria, Angola; freehire's guess: Turkey and 3 other countries");
  assert.equal(job.remote, true);
  assert.equal(job.url, 'https://job-boards.greenhouse.io/acme/jobs/1');
});

test('alive reads freehire closed_at', () => {
  const job = { id: 'freehire:backend-engineer-acme-ab12cd34', source: 'freehire', url: 'https://freehire.me/jobs/backend-engineer-acme-ab12cd34' };
  assert.equal(aliveRequest(job)?.url, 'https://freehire.me/api/v1/jobs/backend-engineer-acme-ab12cd34');
  assert.equal(judgeAlive(job, 200, '{"data":{"closed_at":"2026-12-01T00:00:00Z"}}').state, 'closed');
  assert.equal(judgeAlive(job, 200, '{"data":{"closed_at":null}}').state, 'open');
});

test('freehire reads another page only after a full one that meta.total goes past', () => {
  assert.equal(morePages(100, 0, 250), true);
  assert.equal(morePages(100, 1, 250), true);
  assert.equal(morePages(50, 2, 250), false);
  assert.equal(morePages(100, 1, 200), false);
  assert.equal(morePages(100, 0), true);
});
