import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { keepLocation } from '../src/filter.ts';
import { fetchAshby } from '../src/sources/ashby.ts';
import { fetchGreenhouse } from '../src/sources/greenhouse.ts';
import { fetchHimalayas } from '../src/sources/himalayas.ts';
import { fetchHn } from '../src/sources/hn.ts';
import { fetchLever } from '../src/sources/lever.ts';
import { fetchRemoteOk } from '../src/sources/remoteok.ts';
import { fetchRemotive } from '../src/sources/remotive.ts';
import type { Company, Config, RawJob } from '../src/types.ts';

// A wrong remote flag or date makes the pre-filter drop a posting without a word, so each source's answer is read here.
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
/** Answers the requests in turn. */
const answer = (...bodies: unknown[]) => {
  globalThis.fetch = (async () => Response.json(bodies.shift())) as typeof fetch;
};
const DAY = '2026-12-01T10:00:00.000Z';
const company = (ats: Company['ats']): Company => ({ name: 'Acme', ats, token: 'acme' });
const facts = (jobs: RawJob[]) => jobs.map((j) => [j.externalId, j.company, j.title, j.location, j.remote, j.salary, j.postedAt]);

test('fetchGreenhouse takes the first publishing date, not the last change', async () => {
  answer({ jobs: [{ id: 1, title: ' Engineer ', absolute_url: 'https://acme.test/1', updated_at: '2026-12-20T10:00:00Z', first_published: '2026-12-01T05:00:00-05:00', location: { name: 'Berlin' }, content: '&lt;p&gt;Build APIs.&lt;/p&gt;' }] });
  const jobs = await fetchGreenhouse(company('greenhouse'));
  assert.deepEqual(facts(jobs), [['acme:1', 'Acme', 'Engineer', 'Berlin', null, null, DAY]]);
  assert.equal(jobs[0]?.description, 'Build APIs.');
});

test('fetchLever reads the work model, and "unspecified" as unknown', async () => {
  const job = { text: 'Engineer', hostedUrl: 'https://acme.test/1', createdAt: Date.parse(DAY), categories: { location: 'Izmir', allLocations: ['Izmir', 'Berlin'] }, country: 'TR' };
  answer([
    { ...job, id: 'a', workplaceType: 'unspecified', descriptionPlain: 'Build APIs.', lists: [{ text: 'You have', content: '<li>Go</li>' }], salaryRange: { min: 1, max: 2, currency: 'EUR', interval: 'month' } },
    { ...job, id: 'b', workplaceType: 'remote' },
    { ...job, id: 'c', workplaceType: 'hybrid' },
  ]);
  const jobs = await fetchLever(company('lever'));
  const place = 'Izmir / Berlin / Türkiye';
  assert.deepEqual(facts(jobs), [
    ['acme:a', 'Acme', 'Engineer', place, null, '1-2 EUR month', DAY],
    ['acme:b', 'Acme', 'Engineer', place, true, null, DAY],
    ['acme:c', 'Acme', 'Engineer', place, false, null, DAY],
  ]);
  assert.equal(jobs[0]?.description, 'Build APIs.\n\nYou have\n- Go');
});

test('fetchLever names the country, so the pre-filter knows a remote posting limited to one abroad', async () => {
  const codes = ['DE', 'ES', 'IN', 'SE', 'IT', 'AE', 'GB', 'US', 'FR', 'SG', 'TR'];
  answer([...codes, 'Remote'].map((country) => ({ id: country, text: 'Engineer', hostedUrl: 'https://acme.test/1', categories: { location: 'Remote' }, workplaceType: 'remote', country })));
  const kept = (await fetchLever(company('lever'))).filter((j) => keepLocation(j.location, j.remote));
  assert.deepEqual(kept.map((j) => j.externalId), ['acme:TR', 'acme:Remote']);
});

test('fetchAshby leaves out unlisted postings and takes isRemote before the work model', async () => {
  const job = { title: 'Engineer', jobUrl: 'https://acme.test/1', location: 'Izmir', secondaryLocations: [{ location: 'Berlin' }], address: { postalAddress: { addressCountry: 'Turkey' } }, publishedAt: DAY };
  answer({ jobs: [{ ...job, id: 'a', isRemote: true, workplaceType: 'Hybrid' }, { ...job, id: 'b', workplaceType: 'Remote' }, { ...job, id: 'c' }, { ...job, id: 'd', isListed: false }] });
  assert.deepEqual(facts(await fetchAshby(company('ashby'))), [['acme:a', true], ['acme:b', true], ['acme:c', null]].map(([id, remote]) => [id, 'Acme', 'Engineer', 'Izmir / Berlin / Turkey', remote, null, DAY]));
});

test('fetchHimalayas reads dates in seconds, and no country as worldwide', async () => {
  const job = { title: 'Engineer', companyName: 'Acme', companySlug: 'acme', applicationLink: 'https://himalayas.app/x', pubDate: Date.parse(DAY) / 1000 };
  answer({ jobs: [{ ...job, guid: 'https://himalayas.app/x/a', locationRestrictions: [] }, { ...job, guid: 'https://himalayas.app/x/b', locationRestrictions: ['Turkey', 'Germany'], minSalary: 1, maxSalary: 2, currency: 'EUR' }] });
  const config = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8')) as Config;
  assert.deepEqual(facts(await fetchHimalayas({ ...config, himalayasQueries: ['x'] })), [
    ['acme:a', 'Acme', 'Engineer', 'Worldwide', true, null, DAY],
    ['acme:b', 'Acme', 'Engineer', 'Turkey / Germany', true, '1-2 EUR', DAY],
  ]);
});

test('fetchRemoteOk skips the legal notice and repairs broken letters', async () => {
  answer([{ legal: 'Link back.' }, { id: '1', url: 'https://remoteok.com/1', company: 'Acme', position: 'Engineer', location: 'MÃ¼nich', salary_min: 1, salary_max: 2, date: DAY }]);
  assert.deepEqual(facts(await fetchRemoteOk()), [['1', 'Acme', 'Engineer', 'Münich', true, '1-2 USD', DAY]]);
});

test('fetchRemotive takes a date without a zone as UTC', async () => {
  answer({ jobs: [{ id: 1, url: 'https://remotive.com/1', title: 'Engineer', company_name: 'Acme', candidate_required_location: 'Europe', salary: '', publication_date: '2026-12-01T10:00:00' }] });
  assert.deepEqual(facts(await fetchRemotive()), [['1', 'Acme', 'Engineer', 'Europe', true, null, DAY]]);
});

test('fetchHn reads the "Who is hiring?" thread and skips deleted comments', async () => {
  answer(
    { hits: [{ objectID: '8', title: 'Ask HN: Who wants to be hired?' }, { objectID: '9', title: 'Ask HN: Who is hiring?' }] },
    { children: [{ id: 1, text: 'Acme | Engineer | Remote', author: 'x', created_at: DAY }, { id: 2, text: null, author: null, created_at: DAY }] },
  );
  assert.deepEqual(facts(await fetchHn()), [['1', 'Acme', 'Engineer', 'Remote', null, null, DAY]]);
});
