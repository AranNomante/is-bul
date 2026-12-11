import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { request, retryDelay } from '../src/http.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers with the given statuses in turn and counts the calls. */
function fakeFetch(statuses: number[], headers: Record<string, string> = {}): { calls: () => number } {
  let n = 0;
  globalThis.fetch = (async () => new Response('x', { status: statuses[Math.min(n++, statuses.length - 1)], headers })) as typeof fetch;
  return { calls: () => n };
}

const noWait = async (): Promise<void> => {};

test('retryDelay doubles up to 8 s and follows a short Retry-After', () => {
  assert.equal(retryDelay(0, null, 0), 1000);
  assert.equal(retryDelay(2, null, 0), 4000);
  assert.equal(retryDelay(6, null, 0), 8000);
  assert.equal(retryDelay(0, null, 0.999), 1499);
  assert.equal(retryDelay(0, '5'), 5000);
  assert.equal(retryDelay(0, '600'), null);
});

test('request retries a 429 and a 5xx until an answer comes', async () => {
  const f = fakeFetch([429, 503, 200]);
  const res = await request('https://example.test/jobs', 'text/html', noWait);
  assert.equal(res.status, 200);
  assert.equal(f.calls(), 3);
});

test('request gives up after 4 retries and returns the last answer', async () => {
  const f = fakeFetch([429]);
  assert.equal((await request('https://example.test/jobs', 'text/html', noWait)).status, 429);
  assert.equal(f.calls(), 5);
});

test('request never retries a 403 or a long Retry-After', async () => {
  const f = fakeFetch([403]);
  assert.equal((await request('https://example.test/jobs', 'text/html', noWait)).status, 403);
  assert.equal(f.calls(), 1);
  const g = fakeFetch([429], { 'retry-after': '3600' });
  assert.equal((await request('https://example.test/jobs', 'text/html', noWait)).status, 429);
  assert.equal(g.calls(), 1);
});
