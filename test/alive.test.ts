import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { aliveRequest, boardJob, judgeAlive } from '../src/sources/alive.ts';

const fixture = (name: string): string => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

const greenhouse = { id: 'greenhouse:acme:123', source: 'greenhouse', url: 'https://job-boards.greenhouse.io/acme/jobs/123' };
const ashby = { id: 'ashby:acme:a-1', source: 'ashby', url: 'https://jobs.ashbyhq.com/acme/a-1' };
const himalayas = { id: 'himalayas:acme:support-engineer-42', source: 'himalayas', url: 'https://himalayas.app/companies/acme/jobs/support-engineer-42?utm_source=api' };
const kariyer = { id: 'kariyer:4593987', source: 'kariyer', url: 'https://www.kariyer.net/is-ilani/ornek-backend-4593987' };

test('aliveRequest asks each source about the one posting', () => {
  assert.equal(aliveRequest(greenhouse)?.url, 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/123');
  assert.equal(aliveRequest({ id: 'lever:acme:u-1', source: 'lever', url: 'https://jobs.lever.co/acme/u-1' })?.url, 'https://api.lever.co/v0/postings/acme/u-1');
  assert.equal(aliveRequest({ id: 'lever:acme:u-1', source: 'lever', url: 'https://jobs.eu.lever.co/acme/u-1' })?.url, 'https://api.eu.lever.co/v0/postings/acme/u-1');
  assert.equal(aliveRequest(ashby)?.url, 'https://api.ashbyhq.com/posting-api/job-board/acme');
  assert.equal(aliveRequest(himalayas)?.url, 'https://himalayas.app/jobs/api/companies/acme/jobs/support-engineer-42');
  assert.deepEqual(aliveRequest(kariyer), { url: kariyer.url, accept: 'text/html' });
});

test('boardJob names the board posting behind a Greenhouse or Ashby link, and nothing for other pages', () => {
  const id = '0b6f2c1e-1111-4222-8333-444455556666';
  assert.equal(boardJob('https://job-boards.greenhouse.io/acme/jobs/123?gh_src=x')?.id, 'greenhouse:acme:123');
  assert.equal(boardJob(`https://jobs.ashbyhq.com/acme/${id}/application`)?.id, `ashby:acme:${id}`);
  // An EU board answers on the usual API host too (3 of 3 tried, 2026-12-27).
  assert.equal(boardJob('https://job-boards.eu.greenhouse.io/acme/jobs/123')?.id, 'greenhouse:acme:123');
  for (const url of ['https://jobs.ashbyhq.com/acme', 'https://acme.bamboohr.com/careers/12']) assert.equal(boardJob(url), null, url);
});

test('aliveRequest has no check for sources without a closed signal', () => {
  for (const source of ['hn', 'remotive', 'remoteok']) {
    assert.equal(aliveRequest({ id: `${source}:1`, source, url: 'https://example.com/1' }), null);
  }
});

test('judgeAlive reads 404 and 410 as closed, a refusal or an error as unknown', () => {
  assert.equal(judgeAlive(greenhouse, 404, '{"status":404,"error":"Job not found"}').state, 'closed');
  assert.equal(judgeAlive(himalayas, 410, '{"expiryDate":1765000000}').state, 'closed');
  assert.equal(judgeAlive(kariyer, 404, '<html></html>').state, 'closed');
  assert.equal(judgeAlive(greenhouse, 403, '').state, 'unknown');
  assert.equal(judgeAlive(kariyer, 429, '<html>captcha</html>').state, 'unknown');
  assert.equal(judgeAlive(greenhouse, 500, '').state, 'unknown');
  assert.equal(judgeAlive(greenhouse, 301, '').state, 'unknown');
});

test('judgeAlive takes a JSON answer as open and anything else as unknown', () => {
  assert.equal(judgeAlive(greenhouse, 200, '{"id":123,"title":"Engineer"}').state, 'open');
  assert.equal(judgeAlive(himalayas, 200, '{"title":"Support Engineer"}').state, 'open');
  assert.equal(judgeAlive(greenhouse, 200, '<html>Just a moment...</html>').state, 'unknown');
  assert.equal(judgeAlive(greenhouse, 200, 'null').state, 'unknown');
});

test('judgeAlive finds an Ashby posting on its board, listed', () => {
  const board = (jobs: unknown[]) => JSON.stringify({ jobs });
  assert.equal(judgeAlive(ashby, 200, board([{ id: 'b-2' }, { id: 'a-1', isListed: true }])).state, 'open');
  assert.equal(judgeAlive(ashby, 200, board([{ id: 'b-2' }])).state, 'closed');
  assert.equal(judgeAlive(ashby, 200, board([{ id: 'a-1', isListed: false }])).state, 'closed');
  assert.equal(judgeAlive(ashby, 200, '{"error":"x"}').state, 'unknown');
});

test('judgeAlive reads the kariyer.net detail page', () => {
  assert.equal(judgeAlive(kariyer, 200, fixture('kariyer-detail.html')).state, 'open');
  const takenDown = fixture('kariyer-detail.html').replace('<body>', '<body><div class="notice">İlan yayından kaldırılmıştır.</div>');
  assert.equal(judgeAlive(kariyer, 200, takenDown).state, 'closed');
  // Script text is not on the page: a translation table that holds the notice says nothing.
  const script = fixture('kariyer-detail.html').replace('<body>', '<body><script>var t = {closed: "İlan yayından kaldırılmıştır"};</script>');
  assert.equal(judgeAlive(kariyer, 200, script).state, 'open');
  assert.equal(judgeAlive(kariyer, 200, '<html><title>Bir dakika</title><body>Doğrulama</body></html>').state, 'unknown');
});
