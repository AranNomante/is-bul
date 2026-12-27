import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { keepLocation } from '../src/filter.ts';
import { refusedHosts } from '../src/http.ts';
import { boardPage, fetchFreehire, morePages, toRawJob } from '../src/sources/freehire.ts';
import { fetchHimalayas } from '../src/sources/himalayas.ts';
import type { Config } from '../src/types.ts';
import { aliveRequest, judgeAlive } from '../src/sources/alive.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  refusedHosts.clear();
});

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

test("boardPage builds the posting's page on its employer's board, and nothing for a board it does not know", () => {
  assert.equal(boardPage({ source: 'ashby', external_id: 'acme:12ab-34cd' }), 'https://jobs.ashbyhq.com/acme/12ab-34cd');
  assert.equal(boardPage({ source: 'teamtailor', external_id: 'careers.acme.example:881' }), 'https://careers.acme.example/jobs/881');
  assert.equal(
    boardPage({ source: 'workday', external_id: 'acme.wd1.myworkdayjobs.com/Careers:/job/Remote/Backend-Engineer_R1' }),
    'https://acme.wd1.myworkdayjobs.com/Careers/job/Remote/Backend-Engineer_R1',
  );
  assert.equal(boardPage({ source: 'jobgether', external_id: ':0123456789abcdef01234567' }), null);
  assert.equal(boardPage({ source: 'constructor', external_id: 'acme:1' }), null);
  assert.equal(boardPage({ source: 'ashby', external_id: 'acme:1"><b>' }), null);
  assert.equal(boardPage({ source: 'ashby' }), null);
});

test("a freehire posting carries its employer's page and the form's length beside the freehire page", () => {
  const job = toRawJob({ public_slug: 'x', title: 'Data Engineer', company: 'Acme', source: 'greenhouse', external_id: 'acme:1', apply_questions: 0 });
  assert.equal(job.url, 'https://freehire.me/jobs/x');
  assert.equal(job.applyUrl, 'https://job-boards.greenhouse.io/acme/jobs/1');
  assert.equal(job.applyQuestions, 0);
  const { title, company } = toRawJob({ public_slug: 'x', title: ' Tools &amp; Data Engineer', company: 'Acme ' });
  assert.deepEqual([title, company], ['Tools & Data Engineer', 'Acme']);
  assert.equal(toRawJob({ public_slug: 'y', title: 'Data Engineer', company: 'Acme', source: 'linkedin', external_id: '1' }).applyUrl, null);
});

test("the pre-filter judges the posting's own location, not freehire's guess", () => {
  const at = (location: string) => toRawJob({ public_slug: 'x', title: 'Data Engineer', company: 'Acme', location, work_mode: 'remote', countries: ['tr', 'de'] });
  const kept = (location: string) => keepLocation(at(location).location, true);
  assert.match(at('London').location, /guess: Turkey/);
  assert.equal(kept('London'), false);
  assert.equal(kept('Remote - Poland'), false);
  assert.equal(kept('Remote - EMEA'), true);
  assert.equal(kept(''), true);
  assert.equal(keepLocation("London; freehire's guess: Turkey and 82 other countries; Istanbul", true), true);
  assert.equal(keepLocation('London; open to Turkey and 82 other countries; Berlin', true), false);
});

test('a posting freehire reads as open in a few other countries is dropped unless its location names a wider place', () => {
  const at = (location: string, countries: string[]) => toRawJob({ public_slug: 'x', title: 'Data Engineer', company: 'Acme', location, work_mode: 'remote', countries }).location;
  assert.equal(at('Homeoffice', ['de', 'at']), "Homeoffice; freehire's guess: DE, AT only");
  assert.equal(keepLocation(at('Homeoffice', ['de']), true), false);
  assert.equal(keepLocation(at('', ['it']), true), false);
  assert.equal(keepLocation(at('Remote - Global', ['es', 'gb']), true), true);
  // A long list without Turkey is a region, not a few countries: the location decides.
  assert.equal(at('Remote', ['at', 'be', 'bg', 'cy', 'cz', 'de']), 'Remote');
  assert.equal(at('Anywhere', []), 'Anywhere');
});

test('alive reads freehire closed_at', () => {
  const job = { id: 'freehire:backend-engineer-acme-ab12cd34', source: 'freehire', url: 'https://freehire.me/jobs/backend-engineer-acme-ab12cd34' };
  assert.equal(aliveRequest(job)?.url, 'https://freehire.me/api/v1/jobs/backend-engineer-acme-ab12cd34');
  assert.equal(judgeAlive(job, 200, '{"data":{"closed_at":"2026-12-01T00:00:00Z"}}').state, 'closed');
  assert.equal(judgeAlive(job, 200, '{"data":{"closed_at":null}}').state, 'open');
});

test('freehire reads another page while meta.total goes past this one, also after a page that is a posting short', () => {
  assert.equal(morePages(100, 0, 250), true);
  assert.equal(morePages(100, 1, 250), true);
  assert.equal(morePages(50, 2, 250), false);
  assert.equal(morePages(100, 1, 200), false);
  assert.equal(morePages(100, 0), true);
  assert.equal(morePages(99, 0, 250), true);
  assert.equal(morePages(0, 1, 250), false);
  assert.equal(morePages(99, 0), false);
});

test('freehire leaves out boards whose postings need a language the owner does not speak, or a sign-up', async () => {
  const data = ['djinni', 'dou', 'devglobaljobs', 'justjoin', undefined, 'getmatch', 'cleverstaff', 'remjobs'].map((source, i) => ({ public_slug: `job-${i}`, title: 'Backend Engineer', company: 'Acme', source }));
  globalThis.fetch = (async () => Response.json({ data })) as typeof fetch;
  const ids = async (languages: string[]) => (await fetchFreehire({ freehireSearches: ['a'], languages } as Config)).map((j) => j.externalId);
  assert.deepEqual(await ids(['english']), ['job-3', 'job-4']);
  assert.deepEqual(await ids(['english', 'ukrainian']), ['job-0', 'job-1', 'job-3', 'job-4', 'job-6']);
  assert.deepEqual(await ids(['english', 'russian']), ['job-3', 'job-4', 'job-5']);
});

test('freehire and Himalayas keep the postings read before a request failed, and fail when there are none', async () => {
  let n = 0;
  const answer = (failAt: number, body: () => unknown) => {
    n = 0;
    refusedHosts.clear();
    globalThis.fetch = (async () => (++n >= failAt ? new Response('', { status: 403 }) : Response.json(body()))) as typeof fetch;
  };
  const config = { freehireSearches: ['a', 'b', 'c'], himalayasQueries: ['a', 'b', 'c'] } as Config;

  const freehire = () => ({ data: [{ public_slug: `job-${n}`, title: 'Backend Engineer', company: 'Acme' }] });
  answer(4, freehire);
  assert.equal((await fetchFreehire(config)).length, 3);
  assert.ok(n <= 6, 'each scope stops at the failure');
  answer(1, freehire);
  await assert.rejects(fetchFreehire(config), { cause: 403 });

  const himalayas = () => ({ jobs: [{ title: 'Backend Engineer', companyName: 'Acme', companySlug: 'acme', guid: `https://x.test/${n}`, applicationLink: 'https://x.test' }] });
  answer(2, himalayas);
  assert.equal((await fetchHimalayas(config)).length, 1);
  assert.equal(n, 2);
  answer(1, himalayas);
  await assert.rejects(fetchHimalayas(config), { cause: 403 });
});

test('a search freehire or Himalayas turns down is left out, and the ones after it still run', async () => {
  const asked = new Set<string>();
  globalThis.fetch = (async (url: string) => {
    const { host, searchParams } = new URL(url);
    const q = searchParams.get('q') as string;
    asked.add(q);
    if (q === 'bad') return new Response('', { status: 400 });
    return Response.json(host === 'himalayas.app'
      ? { jobs: [{ title: 'Backend Engineer', companyName: 'Acme', companySlug: 'acme', guid: `https://x.test/${q}`, applicationLink: 'https://x.test' }] }
      : { data: [{ public_slug: q, title: 'Backend Engineer', company: 'Acme' }] });
  }) as typeof fetch;
  const queries = ['a', 'bad', 'c'];
  const config = { freehireSearches: queries, himalayasQueries: queries } as Config;
  for (const run of [fetchFreehire, fetchHimalayas]) {
    asked.clear();
    assert.equal((await run(config)).length, 2);
    assert.deepEqual([...asked], queries);
  }
  await assert.rejects(fetchHimalayas({ himalayasQueries: ['bad'] } as Config), { cause: 400 });
});

test('freehire also asks for remote postings without a place, and for other boards beyond Turkey, two scopes at a time', async () => {
  const asked: Record<string, string>[] = [];
  let running = 0;
  let most = 0;
  globalThis.fetch = (async (url: string) => {
    asked.push(Object.fromEntries(new URL(url).searchParams));
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    return Response.json({ data: [] });
  }) as typeof fetch;
  await fetchFreehire({ freehireSearches: ['a'] } as Config);
  assert.equal(most, 2);
  assert.ok(asked.every((p) => !('offset' in p)), 'the API limits requests with an offset more');
  assert.ok(asked.some((p) => p.source_type === 'ats' && p.regions === 'eu,global,none' && p.work_mode === 'remote'));
  assert.ok(asked.some((p) => p.source_type_exclude === 'ats' && p.regions === 'eu,global' && p.source_exclude === 'whatjobs'));
});

test('freehire reports a refusal, whichever search fails after it', async () => {
  let n = 0;
  globalThis.fetch = (async () => new Response('', { status: n++ ? 400 : 403 })) as typeof fetch;
  await assert.rejects(fetchFreehire({ freehireSearches: ['a'] } as Config), { cause: 403 });
  assert.ok(n > 1, 'the scopes run side by side');
});

test("a remote posting freehire ties to one country is kept when its own text opens it wider", () => {
  const at = (description: string, work_mode: 'remote' | 'onsite' = 'remote') =>
    toRawJob({ public_slug: 'x', title: 'Data Engineer', company: 'Acme', location: 'Madrid', work_mode, countries: ['es'], description });
  const open = at('<p>Work from anywhere in Europe.</p>');
  assert.equal(open.location, "Madrid; freehire's guess: ES only; is-bul's reading: open to Europe or anywhere");
  assert.equal(keepLocation(open.location, open.remote), true);
  for (const j of [at('<p>Remote within Spain.</p>'), at('<p>Work from anywhere up to 3 weeks a year.</p>'), at('<p>Work from anywhere in Europe.</p>', 'onsite')]) {
    assert.equal(j.location, "Madrid; freehire's guess: ES only");
    assert.equal(keepLocation(j.location, j.remote), false);
  }
});
