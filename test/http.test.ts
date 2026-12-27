import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { getJson, refusedHosts, request, retryDelay, statusAsker } from '../src/http.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  refusedHosts.clear();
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
  // The date form of the header; one that has passed asks for no wait of its own.
  const now = Date.parse('2026-12-27T10:00:00Z');
  assert.equal(retryDelay(0, 'Sun, 27 Dec 2026 10:00:20 GMT', 0, now), 20_000);
  assert.equal(retryDelay(0, 'Sun, 27 Dec 2026 11:00:00 GMT', 0, now), null);
  assert.equal(retryDelay(0, 'Sun, 27 Dec 2026 09:00:00 GMT', 0, now), 1000);
  assert.equal(retryDelay(0, 'soon', 0, now), 1000);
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
  assert.equal((await request('https://other.test/jobs', 'text/html', noWait)).status, 429);
  assert.equal(g.calls(), 1);
});

test('request asks a host that answered 403 nothing more, whoever asks', async () => {
  const f = fakeFetch([403, 200]);
  await request('https://example.test/1', 'text/html', noWait);
  await assert.rejects(getJson('https://example.test/2'), { cause: 403 });
  assert.equal(f.calls(), 1);
  assert.equal((await request('https://other.test/1', 'text/html', noWait)).status, 200);
});

test('statusAsker asks a host that answered 403 nothing more, and other hosts still', async () => {
  const f = fakeFetch([403, 200]);
  const ask = statusAsker();
  assert.equal((await ask('https://a.test/1', 'text/html')).status, 403);
  assert.equal((await ask('https://a.test/2', 'text/html')).status, 403);
  assert.equal(f.calls(), 1);
  assert.equal((await ask('https://b.test/1', 'text/html')).status, 200);
});

test('statusAsker asks a host that is down or keeps failing only once, and one that answers 404 again', async () => {
  const calls: string[] = [];
  const ask = statusAsker(async (url) => {
    const { host } = new URL(url);
    calls.push(host);
    if (host === 'down.test') throw new TypeError('fetch failed');
    return { status: host === 'busy.test' ? 503 : 404, body: '' };
  });
  for (const n of [1, 2]) {
    await assert.rejects(ask(`https://down.test/${n}`, 'text/html'), /fetch failed/);
    assert.equal((await ask(`https://busy.test/${n}`, 'text/html')).status, 503);
    assert.equal((await ask(`https://gone.test/${n}`, 'text/html')).status, 404);
  }
  assert.deepEqual(calls, ['down.test', 'busy.test', 'gone.test', 'gone.test']);
});

test('a failed request carries its status, so fetch can tell a refusal', async () => {
  fakeFetch([403]);
  await assert.rejects(getJson('https://a.test/1'), { message: 'HTTP 403 from a.test', cause: 403 });
});
