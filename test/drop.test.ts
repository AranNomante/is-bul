import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropReason, hasAiInterview, inBlockedCountry, isBlocked, isStale, limitedAbroad, opensWider, MAX_AGE_DAYS, needsForeignPermit, onsiteElsewhere } from '../src/filter.ts';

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
  // freehire's guess names countries by code: blocked only when it names no other country.
  assert.equal(inBlockedCountry("Remote; freehire's guess: IN only", countries), true);
  assert.equal(inBlockedCountry("Europe; freehire's guess: IN, BR only; Remote", countries), true);
  assert.equal(inBlockedCountry("Remote; freehire's guess: IN, DE only", countries), false);
  assert.equal(inBlockedCountry('Remote in Europe', countries), false);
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
  assert.equal(dropReason({ ...job, source: 'freehire', postedAt: daysAgo(400) }, {}, NOW), 'stale');
  assert.equal(dropReason({ ...job, source: 'ashby', postedAt: daysAgo(400) }, {}, NOW), null);
  assert.equal(dropReason({ ...job, company: 'micro1' }, lists, NOW), 'blocked');
  assert.equal(dropReason({ ...job, description: 'Start with an AI interview.' }, {}, NOW), 'ai-interview');
  assert.equal(dropReason({ ...job, location: 'Karachi or remote' }, lists, NOW), 'blocked-country');
  assert.equal(dropReason({ ...job, location: 'Karachi or remote' }, {}, NOW), null);
  assert.equal(dropReason({ ...job, description: 'You must be authorized to work in the US.' }, { skipForeignPermits: true }, NOW), 'permit');
  // Both are the owner's choice: a permit demand is kept unless they skip it, an AI interview dropped unless they allow it.
  assert.equal(dropReason({ ...job, description: 'You must be authorized to work in the US.' }, {}, NOW), null);
  assert.equal(dropReason({ ...job, description: 'Start with an AI interview.' }, { skipAiInterviews: false }, NOW), null);
});

test('needsForeignPermit finds a required permit, residence or citizenship abroad, not one in Turkey or one waived', () => {
  for (const s of [
    'Are you currently based in Poland?',
    'Are you currently legally authorized to work in Poland?',
    'Legal eligibility to work in Portugal.',
    'Candidates need the right to work in the UK',
    'A valid EU work permit is required',
    'US citizenship required',
    'You must be located in the United States.',
    'We do not require you to be authorized to work in the US. You must have the right to work in the UK.',
    'No US citizenship needed\nMust have the right to work in the UK',
    'Visa support: no\nUS citizenship',
    'You must be based in Poland. Our team in Turkey will help you.',
    'You must be based in Poland or Romania.',
    'You must be based in the EU, we cannot hire in Turkey.',
    'You must be based in Poland, not Turkey.',
    'You must be based in the EU, Turkey-based applicants cannot be considered.',
    'You must have the right to work in the UK, and you will work with our Turkey team.',
  ]) {
    assert.equal(needsForeignPermit(s), true, s);
  }
  for (const s of [
    'Are you authorized to work in Turkey?',
    'Are you legally authorized to work in your country of residence?',
    'No US work authorization needed.',
    "You don't need a US work permit.",
    'If you are located in the EU or UK visit our privacy policy.',
    'You do not need to be authorized to work in the US or to hold an EU work permit.',
    'You must be based in the UK or Europe.',
    'You must be based in Poland, Romania or Turkey.',
    'You must be eligible to work in the UK or Turkey.',
    'Are you authorized to work in the EU, UK, or Türkiye?',
    'You must be based in the U.S., U.K. or Turkey.',
    'You must be based in the EU or in Turkey.',
    'You must be located in Romania, Bulgaria, or anywhere in Turkey.',
    'You must be located in Poland & Turkey.',
    'No UK passport, Turkey residence or EU citizenship needed.',
    'You should be based in EU time zones.',
    'We work with US citizens and companies.',
  ]) {
    assert.equal(needsForeignPermit(s), false, s);
  }
});

test('onsiteElsewhere drops on-site or hybrid work in a Turkish city outside onsiteCities, and only when it is set', () => {
  const kariyer = (location: string, remote: boolean | null) => ({ source: 'kariyer' as const, location, remote });
  assert.equal(onsiteElsewhere(kariyer('İstanbul(Avr.), İş Yerinde', false), undefined), false);
  assert.equal(onsiteElsewhere(kariyer('İstanbul(Avr.), İş Yerinde', false), ['izmir']), true);
  assert.equal(onsiteElsewhere(kariyer('Kocaeli, Hibrit', false), ['izmir']), true);
  assert.equal(onsiteElsewhere(kariyer('İzmir, İş Yerinde', false), ['izmir']), false);
  assert.equal(onsiteElsewhere(kariyer('İstanbul(Avr.), İş Yerinde; İzmir, İş Yerinde', false), ['izmir']), false);
  assert.equal(onsiteElsewhere(kariyer('Uzaktan / Remote', true), ['izmir']), false);
  // An empty list: no on-site or hybrid work in any Turkish city.
  assert.equal(onsiteElsewhere(kariyer('İzmir, İş Yerinde', false), []), true);
});

test('onsiteElsewhere reads the work model from the location without a flag, and leaves work abroad to the evaluation', () => {
  const job = (location: string, remote: boolean | null = null) => ({ source: 'greenhouse' as const, location, remote });
  assert.equal(onsiteElsewhere(job('Istanbul, Turkey (Hybrid)'), ['izmir']), true);
  assert.equal(onsiteElsewhere(job('Istanbul, Turkey'), ['izmir']), false);
  assert.equal(onsiteElsewhere(job('Remote or hybrid, Istanbul'), ['izmir']), false);
  assert.equal(onsiteElsewhere(job('Berlin, Germany', false), ['izmir']), false);
  assert.equal(onsiteElsewhere(job('Türkiye', false), ['izmir']), false);
  const freehire = (location: string) => ({ source: 'freehire' as const, location, remote: false });
  assert.equal(onsiteElsewhere(freehire('Istanbul, TR'), ['izmir']), true);
  assert.equal(onsiteElsewhere(freehire("Lisbon; freehire's guess: Turkey and 82 other countries"), ['izmir']), false);
  // Rows stored before 0.6.1 say it the old way.
  assert.equal(onsiteElsewhere(freehire('Lisbon; open to Turkey and 82 other countries'), ['izmir']), false);
});

test('dropReason gives onsite only when the config has onsiteCities', () => {
  const job = { company: 'Acme', url: 'https://acme.example/jobs/1', description: 'Build APIs.', postedAt: daysAgo(3), location: 'Ankara, İş Yerinde', source: 'kariyer' as const, remote: false };
  assert.equal(dropReason(job, {}, NOW), null);
  assert.equal(dropReason(job, { onsiteCities: ['izmir'] }, NOW), 'onsite');
  assert.equal(dropReason({ ...job, location: 'İzmir, İş Yerinde' }, { onsiteCities: ['izmir'] }, NOW), null);
});

test('opensWider finds a text that opens the job beyond one country', () => {
  for (const s of [
    'This is a fully remote position open to candidates from any location, with availability in our hours.',
    'Remote (EMEA)', 'Location: Europe', 'You can be based anywhere in Europe.', 'We are hiring across EMEA.', 'Work from anywhere.',
    'Remote from Turkey is fine.', 'Work from any country in the world.',
    'Up to 30 days of holiday a year.\nWork from anywhere.', 'Work from anywhere, five days a week.',
    'Benefits: fully remote (work from anywhere), 30 days of paid holiday per year.', '12-month contract with an option to extend, work from anywhere in Europe.',
    'Location: Anywhere', 'Location: Worldwide', 'Open to candidates worldwide.', 'We welcome applicants from anywhere.',
    'Work from anywhere 5 days a week.', 'Enjoy a 4-day week and work from anywhere.', '6-month contract to work from anywhere in Europe.',
  ]) assert.equal(opensWider(s), true, s);
  for (const s of [
    'Remote within Spain.', 'Work from any location in Spain.', 'Work from anywhere in Poland.', 'Location: anywhere in Poland', 'Trusted by customers worldwide.',
    'Our customers are in Europe and EMEA.', 'You will support clients working across Europe.', 'Our app is available in any country.', '',
    'Work from anywhere (up to 3 weeks per year).', 'Three-week Work from Anywhere option.', '30 days of “Work from anywhere” program',
    'Work from home two days a week, and the opportunity to work from anywhere for up to three weeks a year!',
    'Take up to 30 days a year to work from any location in the world.',
  ]) assert.equal(opensWider(s), false, s);
});

test('limitedAbroad finds a header that names countries without Turkey, unless the text opens the job wider', () => {
  const header = (places: string, text = 'Trusted by customers worldwide.') => `This a Full Remote job, the offer is available from: ${places}\n\n${text}`;
  for (const s of [
    header('Europe, European Union, EMEA, Poland'),
    header('Asia, Middle East, EMEA, APAC, Hashemite Kingdom of Jordan'),
    header('South America, Europe, Latin America, EMEA, Czechia, Colombia.'),
    header('Africa, EMEA, South Africa'),
    header('Europe, EMEA, Poland', 'Work remotely from anywhere in Poland.'),
    header('Europe, EMEA, Poland', 'Work from anywhere up to 3 weeks a year.'),
  ]) assert.equal(limitedAbroad(s), true, s);
  for (const s of [
    header('EMEA'),
    header('Europe, Latin America, EMEA'),
    header('Anywhere'),
    header('Anywhere, Spain'),
    header('Europe, EMEA, Poland, Turkey'),
    header('Europe, EMEA, Poland', 'Work from anywhere: work from wherever keeps you in the zone.'),
    header('Europe, EMEA, Poland', 'You can be based anywhere in Europe.'),
    header('Europe, EMEA, Poland', 'Open to candidates from any location.'),
    header('Europe, EMEA, Poland', 'We are hiring across EMEA.'),
    'We are a remote team in Poland.',
  ]) assert.equal(limitedAbroad(s), false, s);
  const job = { company: 'Acme', url: 'https://acme.test/1', description: header('Europe, EMEA, Poland'), postedAt: null, location: 'Remote' };
  assert.equal(dropReason(job, { skipForeignPermits: true }, NOW), 'location');
  assert.equal(dropReason(job, {}, NOW), null);
});
