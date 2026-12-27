import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import timers from 'node:timers/promises';
import { openDb } from '../src/db.ts';
import { refusedHosts } from '../src/http.ts';
import { fetchKariyer } from '../src/sources/kariyer.ts';
import { fetchLinkedin } from '../src/sources/linkedin.ts';
import { storeJobs } from '../src/store.ts';
import type { Config, RawJob } from '../src/types.ts';

// kariyer.net and LinkedIn allow few requests, so a detail page is asked for only when its text is needed.
const example = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8')) as Config;
const config: Config = {
  ...example,
  kariyerSearches: ['/is-ilanlari?kw=x'],
  linkedinSearches: [{ keywords: 'x', location: 'Turkey', remote: true }],
  blockedCompanies: [{ name: 'Blockedco', reason: 'test' }],
};

let asked: string[] = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  // No 3 s pause between requests.
  mock.method(timers, 'setTimeout', async () => {});
  syncBuiltinESMExports();
  asked = [];
});
afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  globalThis.fetch = realFetch;
  refusedHosts.clear();
});

/** Three cards on the first page: Acme's role, stored already from another source, one of a blocked company, and a new one. */
const CARDS = [['1', 'Acme'], ['2', 'Blockedco'], ['3', 'Globex']] as const;
const db = () => {
  const d = openDb(':memory:');
  const stored: RawJob = {
    source: 'remotive', externalId: '9', company: 'Acme', title: 'Backend Engineer', location: 'Worldwide', remote: true,
    url: 'https://example.com/9', description: 'Build APIs.', salary: null, postedAt: null,
  };
  assert.equal(storeJobs(d, config, 'remotive', [stored], new Date().toISOString()), 1);
  return d;
};

function site(list: string, isDetail: RegExp, detail: string): void {
  let lists = 0;
  globalThis.fetch = (async (url: string) => {
    const id = url.match(isDetail)?.[1];
    if (id) asked.push(id);
    return new Response(id ? detail : lists++ ? '' : list);
  }) as typeof fetch;
}

test('fetchLinkedin asks for the text of new postings only', async () => {
  const card = ([id, company]: readonly [string, string]) => `<li><div data-entity-urn="urn:li:jobPosting:${id}">
    <h3 class="base-search-card__title">Backend Engineer</h3><h4 class="base-search-card__subtitle">${company}</h4>
    <span class="job-search-card__location">Turkey</span></div></li>`;
  site(CARDS.map(card).join(''), /jobPosting\/(\d+)/, '<div class="show-more-less-html__markup">Build APIs.</div>');
  const jobs = await fetchLinkedin(config, db());
  assert.deepEqual(asked, ['3']);
  assert.deepEqual(jobs.map((j) => [j.externalId, j.description]), [['1', ''], ['3', 'Build APIs.']]);
});

test('fetchLinkedin reads a remote posting listed under another country once, and keeps it only when its text opens it wider', async () => {
  const card = (id: string) => `<li><div data-entity-urn="urn:li:jobPosting:${id}">
    <h3 class="base-search-card__title">Backend Engineer</h3><h4 class="base-search-card__subtitle">Company ${id}</h4>
    <span class="job-search-card__location">${id === '6' ? 'Turkey' : 'Spain'}</span></div></li>`;
  const texts: Record<string, string> = { 4: 'Remote within Spain.', 5: 'Open to candidates from any location.', 6: 'Build APIs.' };
  const d = openDb(':memory:');
  const run = async (remote: boolean) => {
    asked = [];
    let lists = 0;
    globalThis.fetch = (async (url: string) => {
      const id = url.match(/jobPosting\/(\d+)/)?.[1];
      if (id) asked.push(id);
      return new Response(id ? `<div class="show-more-less-html__markup">${texts[id]}</div>` : lists++ ? '' : ['4', '5', '6'].map(card).join(''));
    }) as typeof fetch;
    const c = { ...config, linkedinSearches: [{ keywords: 'x', location: 'EMEA', remote }] };
    storeJobs(d, c, 'linkedin', await fetchLinkedin(c, d), new Date().toISOString());
    return asked;
  };
  const rows = () => d.prepare('SELECT id, location, last_seen FROM jobs ORDER BY id').all() as { id: string; location: string; last_seen: string }[];
  // Without LinkedIn's remote filter the country stands.
  assert.deepEqual(await run(false), ['6']);
  assert.deepEqual(await run(true), ['4', '5']);
  assert.deepEqual(rows().map((r) => [r.id, r.location]), [
    ['linkedin:5', "Spain; is-bul's reading: open to Europe or anywhere"],
    ['linkedin:6', 'Turkey'],
  ]);
  // The next run asks for neither again, and still counts the kept one as seen.
  d.prepare("UPDATE jobs SET last_seen = '2026-01-01'").run();
  assert.deepEqual(await run(true), []);
  assert.ok(rows().every((r) => r.last_seen > '2026-01-01'));
});

test('fetchLinkedin reads the newest postings first when there are more than a run reads', async () => {
  // 61 cards, the oldest first; a run reads 60.
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const cards = Array.from({ length: 61 }, (_, i) => `<li><div data-entity-urn="urn:li:jobPosting:${100 + i}">
    <h3 class="base-search-card__title">Backend Engineer</h3><h4 class="base-search-card__subtitle">Company ${i}</h4>
    <span class="job-search-card__location">Spain</span><time class="job-search-card__listdate" datetime="${day(i ? 1 : 6)}"></time></div></li>`);
  site(cards.join(''), /jobPosting\/(\d+)/, '<div class="show-more-less-html__markup">Build APIs.</div>');
  const warn = mock.method(console, 'warn', () => {});
  await fetchLinkedin(config, openDb(':memory:'));
  assert.equal(asked.length, 60);
  assert.ok(!asked.includes('100'));
  assert.match(String(warn.mock.calls[0]?.arguments[0]), /1 posting left unread/);
});

test('fetchLinkedin reads a role listed in several countries once a run', async () => {
  const cards = ['Spain', 'Poland', 'Germany'].map((country, i) => `<li><div data-entity-urn="urn:li:jobPosting:${7 + i}">
    <h3 class="base-search-card__title">Backend Engineer</h3><h4 class="base-search-card__subtitle">Acme</h4>
    <span class="job-search-card__location">${country}</span></div></li>`);
  site(cards.join(''), /jobPosting\/(\d+)/, '<div class="show-more-less-html__markup">Work from anywhere.</div>');
  await fetchLinkedin(config, openDb(':memory:'));
  assert.deepEqual(asked, ['7']);
});

test('fetchKariyer asks for the text of new postings only', async () => {
  const card = ([id, company]: readonly [string, string]) => `<div data-test="ad-card" workModelText="Uzaktan / Remote"><a href="/is-ilani/x-${id}">
    <span data-test="ad-card-title">Backend Engineer</span><span data-test="subtitle">${company}</span></a></div>`;
  site(CARDS.map(card).join(''), /is-ilani\/x-(\d+)/, '<div data-test="qualifications-and-job-description">Build APIs.<div class="job-detail-description-footer"></div></div>');
  const jobs = await fetchKariyer(config, db());
  assert.deepEqual(asked, ['3']);
  assert.equal(jobs.length, 3);
  assert.match(jobs.find((j) => j.externalId === '3')?.description ?? '', /Build APIs\./);
});

test('kariyer.net and LinkedIn leave out a search the site turns down, and stop at a refusal', async () => {
  const searches = ['bad', 'a', 'no', 'c'];
  const run = (statuses: Record<string, number>, names = searches) => {
    asked = [];
    refusedHosts.clear();
    globalThis.fetch = (async (url: string) => {
      const { searchParams } = new URL(url);
      const q = searchParams.get('kw') ?? searchParams.get('keywords');
      if (!q) return new Response('');
      asked.push(q);
      if (statuses[q]) return new Response('', { status: statuses[q] });
      return new Response(`<div data-test="ad-card"><a href="/is-ilani/x-${q.charCodeAt(0)}"><span data-test="ad-card-title">Backend Engineer</span></a></div>
        <div data-entity-urn="urn:li:jobPosting:${q.charCodeAt(0)}"><h3 class="base-search-card__title">Backend Engineer</h3></div>`);
    }) as typeof fetch;
    const c = { ...config, kariyerSearches: names.map((q) => `/is-ilanlari?kw=${q}`), linkedinSearches: names.map((keywords) => ({ keywords, location: 'x' })) };
    return { kariyer: () => fetchKariyer(c, openDb(':memory:')), linkedin: () => fetchLinkedin(c, openDb(':memory:')) };
  };
  for (const site of ['kariyer', 'linkedin'] as const) {
    await run({ bad: 404 })[site]();
    assert.deepEqual([...new Set(asked)], searches, site);
    await run({ bad: 404, no: 403 })[site]();
    assert.deepEqual([...new Set(asked)], ['bad', 'a', 'no'], site);
    await assert.rejects(run({ bad: 404 }, ['bad'])[site](), { cause: 404 }, site);
  }
});

test('kariyer.net and LinkedIn go on to the next job page after one that is gone', async () => {
  const run = async (fetchJobs: typeof fetchKariyer, detail: RegExp, card: (id: number) => string, page: string) => {
    let lists = 0;
    globalThis.fetch = (async (url: string) => {
      const id = url.match(detail)?.[1];
      if (!id) return new Response(lists++ ? '' : [1, 2, 3].map(card).join(''));
      return id === '1' ? new Response('', { status: 404 }) : new Response(page);
    }) as typeof fetch;
    const jobs = await fetchJobs({ ...config, kariyerSearches: ['/is-ilanlari?kw=x'], linkedinSearches: [{ keywords: 'x', location: 'Turkey' }] }, openDb(':memory:'));
    return jobs.filter((j) => j.description.includes('Build APIs.')).map((j) => j.externalId);
  };
  mock.method(console, 'warn', () => {});
  assert.deepEqual(await run(fetchKariyer, /is-ilani\/x-(\d+)/, (id) => `<div data-test="ad-card"><a href="/is-ilani/x-${id}"><p data-test="ad-card-title">Backend Engineer</p>
    <p data-test="subtitle">Company ${id}</p><p data-test="location">İstanbul</p></a></div>`, '<div data-test="qualifications-and-job-description">Build APIs.</div>'), ['2', '3']);
  assert.deepEqual(await run(fetchLinkedin, /jobPosting\/(\d+)/, (id) => `<div data-entity-urn="urn:li:jobPosting:${id}"><h3 class="base-search-card__title">Backend Engineer</h3>
    <h4 class="base-search-card__subtitle">Company ${id}</h4><span class="job-search-card__location">Turkey</span></div>`, '<div class="show-more-less-html__markup">Build APIs.</div>'), ['2', '3']);
});

test('fetchLinkedin says so when it can read no card, or no text, on the pages it gets', async () => {
  const warn = mock.method(console, 'warn', () => {});
  const said = () => warn.mock.calls.map((c) => String(c.arguments[0])).join('\n');
  site('<li class="new-card">Backend Engineer</li>', /jobPosting\/(\d+)/, '');
  assert.deepEqual(await fetchLinkedin(config, openDb(':memory:')), []);
  assert.match(said(), /no job card on any search page/);
  const card = `<div data-entity-urn="urn:li:jobPosting:7"><h3 class="base-search-card__title">Backend Engineer</h3>
    <h4 class="base-search-card__subtitle">Acme</h4><span class="job-search-card__location">Turkey</span></div>`;
  site(card, /jobPosting\/(\d+)/, '<div class="new-name">Build APIs.</div>');
  assert.deepEqual(await fetchLinkedin(config, openDb(':memory:')), []);
  assert.match(said(), /no text on 1 of 1 posting pages/);
});

test('fetchKariyer reads the first page of every search before any second page, and goes on after a page of known cards', async () => {
  const from = (start: number, count: number) => Array.from({ length: count }, (_, i) => start + i);
  const run = async (lists: number[][]) => {
    const read: string[] = [];
    globalThis.fetch = (async (url: string) => {
      const { pathname, searchParams } = new URL(url);
      const page = Number(searchParams.get('cp') ?? 1);
      read.push(`${pathname.split('/s')[1]}:${page}`);
      const ids = (lists[Number(pathname.split('/s')[1])] as number[]).slice((page - 1) * 50, page * 50);
      return new Response(ids.map((id) => `<div data-test="ad-card"><a href="/is-ilani/x-${id}"><p data-test="ad-card-title">Zzz</p></a></div>`).join(''));
    }) as typeof fetch;
    const jobs = await fetchKariyer({ ...config, kariyerSearches: lists.map((_, i) => `/is-ilanlari/s${i}`) }, openDb(':memory:'));
    return { read, found: jobs.length };
  };
  assert.equal((await run([from(1, 50), [...from(1, 50), ...from(101, 100)]])).found, 150);
  const busy = await run(from(0, 12).map((i) => from(i * 1000 + 1, 250)));
  assert.equal(busy.read.length, 40);
  assert.deepEqual(busy.read.slice(0, 13), [...from(0, 12).map((i) => `${i}:1`), '0:2']);
});

test('kariyer.net and LinkedIn ask for no more job pages after one is refused', async () => {
  const run = async (fetchJobs: typeof fetchKariyer, detail: RegExp, card: (id: number) => string) => {
    let asked = 0;
    globalThis.fetch = (async (url: string) => {
      if (!detail.test(url)) return new Response([1, 2, 3].map(card).join(''));
      asked++;
      return new Response('', { status: 403 });
    }) as typeof fetch;
    await fetchJobs({ ...config, kariyerSearches: ['/is-ilanlari?kw=x'], linkedinSearches: [{ keywords: 'x', location: 'Turkey' }] }, openDb(':memory:'));
    return asked;
  };
  mock.method(console, 'warn', () => {});
  assert.equal(await run(fetchKariyer, /\/is-ilani\//, (id) => `<div data-test="ad-card"><a href="/is-ilani/x-${id}"><p data-test="ad-card-title">Backend Engineer</p>
    <p data-test="subtitle">Company ${id}</p><p data-test="location">İstanbul</p></a></div>`), 1);
  assert.equal(await run(fetchLinkedin, /\/jobPosting\//, (id) => `<div data-entity-urn="urn:li:jobPosting:${id}"><h3 class="base-search-card__title">Backend Engineer</h3>
    <h4 class="base-search-card__subtitle">Company ${id}</h4><span class="job-search-card__location">Turkey</span></div>`), 1);
});
