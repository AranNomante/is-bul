import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import timers from 'node:timers/promises';
import { openDb } from '../src/db.ts';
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
