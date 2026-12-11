import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseWebResults, postingUrl } from '../src/sources/websearch.ts';

const ok = (url: string) => {
  const r = postingUrl(url);
  assert.ok('url' in r, `${url}: ${'problem' in r ? r.problem : ''}`);
  return r.url;
};
const no = (url: string) => {
  const r = postingUrl(url);
  assert.ok('problem' in r, `${url} should be rejected`);
  return r.problem;
};

test('postingUrl accepts one posting on an ATS host, without tracking parameters', () => {
  assert.equal(ok('https://job-boards.greenhouse.io/acme/jobs/4012345?gh_src=x#apply'), 'https://job-boards.greenhouse.io/acme/jobs/4012345');
  ok('https://boards.greenhouse.io/acme/jobs/4012345');
  ok('https://job-boards.eu.greenhouse.io/acme/jobs/4012345');
  ok('https://jobs.lever.co/acme/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0');
  ok('https://jobs.eu.lever.co/acme/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/');
  ok('https://jobs.ashbyhq.com/Acme/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0');
  ok('https://acme.recruitee.com/o/senior-backend-engineer');
  ok('https://apply.workable.com/acme/j/1A2B3C4D5E/');
  ok('https://jobs.smartrecruiters.com/Acme/743999912345678-backend-engineer');
  ok('https://acme.teamtailor.com/jobs/4512345-backend-engineer');
  ok('https://acme.jobs.personio.de/job/1234567');
});

test('postingUrl rejects ATS boards, searches and apply forms', () => {
  for (const url of [
    'https://job-boards.greenhouse.io/acme',
    'https://job-boards.greenhouse.io/acme/jobs',
    'https://boards.greenhouse.io/acme?keyword=backend',
    'https://jobs.lever.co/acme',
    'https://jobs.lever.co/acme?team=Engineering',
    'https://jobs.lever.co/acme/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/apply',
    'https://jobs.ashbyhq.com/acme',
    'https://acme.recruitee.com/',
    'https://apply.workable.com/acme/',
  ]) {
    assert.match(no(url), /ATS page that is not one posting/, url);
  }
});

test('postingUrl accepts one posting on a company career page', () => {
  ok('https://www.acme.com/careers/senior-backend-engineer');
  ok('https://acme.com/en/jobs/12345');
  ok('https://careers.acme.com/backend-engineer-istanbul');
  ok('https://acme.com.tr/kariyer/yazilim-muhendisi-backend');
  assert.equal(ok('https://acme.com/about/careers?gh_jid=4012345&utm_source=x'), 'https://acme.com/about/careers?gh_jid=4012345');
});

test('postingUrl rejects list, search and other pages on a company site', () => {
  for (const url of [
    'https://acme.com/careers',
    'https://acme.com/careers/',
    'https://acme.com/jobs/search',
    'https://acme.com/careers/all',
    'https://acme.com/careers/engineering',
    'https://acme.com/careers/senior-backend-engineer/locations',
    'https://acme.com/jobs/12345?q=backend',
    'https://acme.com/careers?location=remote',
    'https://acme.com/blog/how-we-hire-backend-engineers-2026',
    'https://careers.acme.com/',
    'not a url',
    'ftp://acme.com/careers/12345',
  ]) {
    no(url);
  }
});

test('postingUrl rejects LinkedIn, Indeed and Glassdoor, which need a separate owner decision', () => {
  for (const url of [
    'https://www.linkedin.com/jobs/view/4012345678',
    'https://tr.linkedin.com/jobs/view/backend-engineer-at-acme-4012345678',
    'https://lnkd.in/abc123',
    'https://www.indeed.com/viewjob?jk=abc123',
    'https://tr.indeed.com/viewjob?jk=abc123',
    'https://www.glassdoor.com/job-listing/backend-engineer-acme-JV_IC123_KO0,16_KE17,21.htm?jl=1009',
    'https://www.glassdoor.co.uk/job-listing/backend-engineer-12345',
  ]) {
    assert.match(no(url), /separate owner decision/, url);
  }
});

test('postingUrl rejects job boards and shortened links', () => {
  for (const url of [
    'https://www.kariyer.net/is-ilani/acme-backend-developer-1234567',
    'https://himalayas.app/companies/acme/jobs/backend-engineer-12345',
    'https://remoteok.com/remote-jobs/12345-backend-engineer',
    'https://wellfound.com/jobs/12345-backend-engineer',
    'https://bit.ly/3abcdef',
  ]) {
    assert.match(no(url), /job board or shortened link/, url);
  }
});

const result = (over: Record<string, unknown> = {}) => ({
  company: 'Acme',
  title: 'Senior Backend Engineer',
  url: 'https://job-boards.greenhouse.io/acme/jobs/4012345',
  location: 'Remote, EMEA',
  snippet: 'Acme is hiring a Senior Backend Engineer (remote, EMEA) to build data pipelines.',
  ...over,
});

test('parseWebResults builds websearch postings from valid results', () => {
  const { jobs, rejected } = parseWebResults([result({ remote: true, postedAt: '2026-12-01', query: 'site:job-boards.greenhouse.io backend' })]);
  assert.deepEqual(rejected, []);
  assert.deepEqual(jobs, [
    {
      source: 'websearch',
      externalId: 'job-boards-greenhouse-io-acme-jobs-4012345',
      company: 'Acme',
      title: 'Senior Backend Engineer',
      location: 'Remote, EMEA',
      remote: true,
      url: 'https://job-boards.greenhouse.io/acme/jobs/4012345',
      description: 'Acme is hiring a Senior Backend Engineer (remote, EMEA) to build data pipelines.',
      salary: null,
      postedAt: '2026-12-01T00:00:00.000Z',
    },
  ]);
  assert.equal(parseWebResults([result()]).jobs[0]?.remote, null);
});

test('parseWebResults rejects malformed results and disallowed URLs, and keeps the rest', () => {
  const { jobs, rejected } = parseWebResults([
    result(),
    'a string',
    null,
    [result()],
    result({ company: '' }),
    result({ title: 42 }),
    result({ snippet: '   ' }),
    result({ location: undefined }),
    result({ remote: 'yes' }),
    result({ postedAt: 'last week' }),
    result({ query: 3 }),
    result({ description: 'extra' }),
    result({ url: 'https://www.linkedin.com/jobs/view/4012345678' }),
    result({ url: 'https://job-boards.greenhouse.io/acme' }),
  ]);
  assert.equal(jobs.length, 1);
  assert.deepEqual(
    rejected.map((r) => r.replace(/^#(\d+).*?: /, '$1: ')),
    [
      '1: not an object',
      '2: not an object',
      '3: not an object',
      '4: company must be a non-empty string',
      '5: title must be a non-empty string',
      '6: snippet must be a non-empty string',
      '7: location must be a string',
      '8: remote must be true, false or null',
      '9: postedAt must be an ISO 8601 date or null',
      '10: query must be a string',
      '11: unknown field(s): description',
      '12: www.linkedin.com: LinkedIn, Indeed and Glassdoor need a separate owner decision',
      '13: job-boards.greenhouse.io: an ATS page that is not one posting',
    ],
  );
});
