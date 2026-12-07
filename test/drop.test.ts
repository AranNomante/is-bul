import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropReason, hasAiInterview, inBlockedCountry, isBlocked, isStale, MAX_AGE_DAYS } from '../src/filter.ts';

const NOW = Date.parse('2026-12-07T00:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

test('isStale drops postings first published over MAX_AGE_DAYS ago and keeps undated ones', () => {
  assert.equal(isStale(daysAgo(MAX_AGE_DAYS - 1), NOW), false);
  assert.equal(isStale(daysAgo(MAX_AGE_DAYS + 1), NOW), true);
  assert.equal(isStale('2021-02-19T00:00:00Z', NOW), true);
  assert.equal(isStale(null, NOW), false);
  assert.equal(isStale('not a date', NOW), false);
});

test('isBlocked matches the company name as whole words, case-insensitively', () => {
  const blocked = ['micro1', 'Mercor', 'Lemon.io', 'Appen', 'Invisible Technologies'];
  assert.equal(isBlocked({ company: 'MICRO1', url: 'https://himalayas.app/x' }, blocked), true);
  assert.equal(isBlocked({ company: 'Invisible Technologies', url: 'https://x.y' }, blocked), true);
  assert.equal(isBlocked({ company: 'Mercorp Ltd', url: 'https://x.y' }, blocked), false);
  assert.equal(isBlocked({ company: 'Invisible', url: 'https://x.y' }, blocked), false);
});

test('isBlocked takes the whole company name, give or take a legal form or brand suffix', () => {
  const blocked = ['Turing', 'Prolific', 'Outlier', 'Mercor'];
  assert.equal(isBlocked({ company: 'Turing.com', url: 'https://x.y' }, blocked), true);
  assert.equal(isBlocked({ company: 'Outlier AI', url: 'https://x.y' }, blocked), true);
  assert.equal(isBlocked({ company: 'Mercor, Inc.', url: 'https://x.y' }, blocked), true);
  assert.equal(isBlocked({ company: 'The Alan Turing Institute', url: 'https://x.y' }, blocked), false);
  assert.equal(isBlocked({ company: 'Prolific Machines', url: 'https://x.y' }, blocked), false);
  assert.equal(isBlocked({ company: 'Acme', url: 'https://www.turing.ac.uk/jobs/1' }, blocked), false);
  assert.equal(isBlocked({ company: 'Acme', url: 'https://jobs.turing.com/1' }, blocked), true);
});

test('isBlocked matches the URL host by whole label or whole domain', () => {
  const blocked = ['Mercor', 'Lemon.io', 'Appen'];
  assert.equal(isBlocked({ company: 'Acme', url: 'https://work.mercor.com/jobs/1' }, blocked), true);
  assert.equal(isBlocked({ company: 'Acme', url: 'https://lemon.io/jobs/1' }, blocked), true);
  assert.equal(isBlocked({ company: 'Acme', url: 'https://happening.com/jobs/1' }, blocked), false);
  assert.equal(isBlocked({ company: 'Acme', url: 'not a url' }, blocked), false);
  assert.equal(isBlocked({ company: 'Acme', url: 'https://work.mercor.com' }, []), false);
});

test('hasAiInterview finds AI-interview screening in the description', () => {
  assert.equal(hasAiInterview('Step 1: a 20-minute AI interview with Zara.'), true);
  assert.equal(hasAiInterview('You will complete an AI-powered video interview.'), true);
  assert.equal(hasAiInterview('First you are interviewed by our AI recruiter.'), true);
  assert.equal(hasAiInterview('Build AI tooling and interview customers weekly.'), false);
  assert.equal(hasAiInterview('A technical interview with two engineers.'), false);
  assert.equal(hasAiInterview('We build an AI interview platform used by 500 recruiters.'), false);
  assert.equal(hasAiInterview('Our AI recruiter and AI interviewer products screen candidates for clients.'), false);
});

test('isBlocked takes a blocked name that starts an HN first line up to a separator', () => {
  const blocked = ['Tether', 'Prolific'];
  const hn = (company: string) => ({ company, url: 'https://news.ycombinator.com/item?id=1' });
  assert.equal(isBlocked(hn('Tether / Holepunch – Senior Node.js Engineer – 100% Remote Worldwide'), blocked), true);
  assert.equal(isBlocked(hn('Tether | Backend Engineer | Remote'), blocked), true);
  assert.equal(isBlocked(hn('Tether (Holepunch) - Engineer'), blocked), true);
  assert.equal(isBlocked(hn('Tether - Engineer - Remote'), blocked), true);
  assert.equal(isBlocked(hn('Prolific Machines | Engineer'), blocked), false);
  assert.equal(isBlocked(hn('Tethering Labs / Engineer'), blocked), false);
});

test('inBlockedCountry matches country names and aliases in the location as whole words', () => {
  const countries = [
    { name: 'India', aliases: ['Bangalore', 'Bengaluru'], reason: 'pay bands' },
    { name: 'Brazil', aliases: ['latam'], reason: 'pay bands' },
  ];
  assert.equal(inBlockedCountry('Remote (India)', countries), true);
  assert.equal(inBlockedCountry('Bengaluru, Karnataka', countries), true);
  assert.equal(inBlockedCountry('Remote - Europe or LATAM', countries), true);
  assert.equal(inBlockedCountry('Indiana, US', countries), false);
  assert.equal(inBlockedCountry('Remote, Worldwide', countries), false);
  assert.equal(inBlockedCountry('Remote (India)', []), false);
});

test('dropReason names the first reason a posting is left out, or null', () => {
  const job = {
    company: 'Acme',
    url: 'https://acme.com/1',
    description: 'Backend role.',
    postedAt: daysAgo(3),
    location: 'Remote, EMEA',
  };
  const lists = {
    blockedCompanies: [{ name: 'micro1', reason: 'pool' }],
    blockedCountries: [{ name: 'Pakistan', aliases: ['Karachi'], reason: 'pay bands' }],
  };
  assert.equal(dropReason(job, lists, NOW), null);
  assert.equal(dropReason({ ...job, postedAt: daysAgo(400) }, {}, NOW), 'stale');
  assert.equal(dropReason({ ...job, company: 'micro1' }, lists, NOW), 'blocked');
  assert.equal(dropReason({ ...job, description: 'Start with an AI interview.' }, {}, NOW), 'ai-interview');
  assert.equal(dropReason({ ...job, location: 'Karachi or remote' }, lists, NOW), 'blocked-country');
  assert.equal(dropReason({ ...job, location: 'Karachi or remote' }, {}, NOW), null);
});
