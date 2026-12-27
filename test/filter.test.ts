import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBlocked, keepLocation, laneHint, needsForeignPermit, needsOtherLanguage, screen } from '../src/filter.ts';
import { readFileSync } from 'node:fs';
import type { Config, RawJob } from '../src/types.ts';

// The tests run against the shipped example, so they also check that it works.
const config = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8')) as Config;

test('keepLocation keeps places reachable from Turkey', () => {
  for (const loc of ['Remote - EMEA', 'Istanbul, Turkey', 'İstanbul (Hybrid)', 'Remote', 'Europe, USA', 'Worldwide', 'İzmir', 'Remote / TR']) {
    assert.equal(keepLocation(loc, null), true, loc);
  }
  assert.equal(keepLocation('', true), true, 'remote board without a location');
});

test('keepLocation drops remote jobs limited to other regions and on-site jobs abroad', () => {
  for (const loc of [
    'Remote (US)',
    'US Only',
    'New York, NY',
    'Remote - Germany',
    'Canada Only',
    'London, UK',
    'Remote, USA timezones',
    'Remote, South Korea',
    'Remote, AMER',
    'Remote - Berlin',
    'Remote-Friendly (Travel-Required) | San Francisco, CA | Seattle, WA',
    'Austin, TX (Remote)',
  ]) {
    assert.equal(keepLocation(loc, null), false, loc);
  }
  assert.equal(keepLocation('United States', true), false, 'Lever remote job in the US');
  assert.equal(keepLocation('London / Stockholm / GB', true), false, 'Lever remote job with a country code');
});

test('keepLocation reads the Turkish location strings of kariyer.net and LinkedIn', () => {
  for (const loc of [
    'İzmir, İş Yerinde',
    'İzmir +62 il daha, İş Yerinde',
    'İstanbul (Hibrit)',
    'İstanbul(Avr.), Hibrit',
    'İstanbul (Tümü), İzmir, Hibrit',
    'İZMİR',
    'Uzaktan',
    'Uzaktan / Remote',
    'Kayseri, Uzaktan / Remote',
    'Türkiye',
    'İstanbul, Türkiye',
  ]) {
    assert.equal(keepLocation(loc, null), true, loc);
  }
  assert.equal(keepLocation('', true), true, 'kariyer.net remote card without a city');
  for (const loc of ['Kayseri, İş Yerinde', 'Muğla, Hibrit', 'Adana']) assert.equal(keepLocation(loc, false), false, loc);
  // The home city counts whatever its size.
  assert.equal(keepLocation('Adana, İş Yerinde', false, ['Adana']), true);
});

test('laneHint sorts titles into lanes and drops the rest', () => {
  assert.equal(laneHint('Senior Backend Engineer', config), 'core');
  assert.equal(laneHint('Yazılım Mühendisi', config), 'core');
  assert.equal(laneHint('Kıdemli Yazılım Geliştirme Uzmanı', config), 'core');
  assert.equal(laneHint('Yazılım Destek Sorumlusu', config), 'easy');
  assert.equal(laneHint('Yazılım Stajyeri', config), null);
  assert.equal(laneHint('Firmware Engineer', config), 'diploma');
  assert.equal(laneHint('ELEKTRİK ELEKTRONİK MÜHENDİSİ', config), 'diploma');
  assert.equal(laneHint('Customer Support Specialist', config), 'easy');
  assert.equal(laneHint('Çevirmen (İngilizce)', config), 'easy');
  assert.equal(laneHint('Engineering Manager', config), null);
  assert.equal(laneHint('Account Executive', config), null);
  assert.equal(laneHint('Multiple roles', config, 'We are hiring a Data Engineer and a QA lead'), 'core');
});

test('laneHint keeps AI and data roles in the core lane with a word in between, a suffix or a Turkish title', () => {
  for (const title of [
    'Artificial Intelligence Engineer', 'Data Products Engineer', 'Data & AI Architect', 'AI engineering roles',
    'Solutions Architect (AI)', 'Reliability Engineer - GenAI', 'Yapay Zeka Mühendisi', 'Kıdemli Veri Mühendisi',
    'Senior Software Development Engineer',
  ]) {
    assert.equal(laneHint(title, config), 'core', title);
  }
  for (const title of ['Data Center Engineer', 'Datacenter Facilities Engineer', 'Air Systems Engineer', 'Makine Mühendisi', 'Software Development Engineer in Test']) {
    assert.equal(laneHint(title, config), 'diploma', title);
  }
});

test('laneHint treats a lane with no terms as turned off', () => {
  const noEasy = { ...config, lanes: { ...config.lanes, easy: [] } };
  assert.equal(laneHint('Customer Support Specialist', noEasy), null);
  assert.equal(laneHint('Acme Widget Polisher', noEasy), null);
  assert.equal(laneHint('Software Engineer - AI Trainer', noEasy), null);
  assert.equal(laneHint('Senior Backend Engineer', noEasy), 'core');
});

test('laneHint catches the titles AI-training, annotation and support sources use', () => {
  for (const title of [
    'Python Coding Specialist - Freelance AI Trainer Project',
    'Data Annotator',
    'Search Quality Rater',
    'Personalized Internet Assessor',
    'Linux User for AI Data Training',
    'AI Evaluation Specialist',
    'LLM Trainer - Agent Function Call',
    'English Linguistic Specialist',
    'Turkish Language Expert',
    'Freelance Proofreader',
    'Customer Experience Associate',
    'Customer Experience (CX) Specialist',
    'Remote Call Center Agents',
    'English - Turkish Interpreters',
    'AI Text Validation Associate - Turkish',
    'Generative AI Analyst - Turkish (Turkey)',
    'Türkiye | Destek Ekibi Uzmanı',
  ]) {
    assert.equal(laneHint(title, config), 'easy', title);
  }
});

test('laneHint puts AI-training gigs in the easy lane even when they name an engineering role', () => {
  assert.equal(laneHint('Software Engineer - AI Trainer', config), 'easy');
  assert.equal(laneHint('AI QA Trainer - LLM Evaluation', config), 'easy');
  assert.equal(laneHint('Developer Workflows AI Task Auditor', config), 'easy');
  assert.equal(laneHint('ML Engineer, AI Training Infrastructure', config), 'core');
});

test('needsOtherLanguage flags titles that name a language the candidate does not speak', () => {
  const spoken = ['turkish', 'english'];
  for (const title of [
    'Khmer Language Specialist - Freelance AI Trainer Project',
    'Coding Specialist (Fluent in German) - Freelance AI Trainer Project',
    'Customer Support Representative (Italian Desk)',
    'Almanca Bilen Müşteri Hizmetleri Temsilcisi',
    'Freelance Translator, Simplified Chinese to Turkish',
  ]) {
    assert.equal(needsOtherLanguage(title, spoken), true, title);
  }
  assert.equal(needsOtherLanguage('Turkish Language Specialist – AI Trainer', spoken), false);
  assert.equal(needsOtherLanguage('Almanca Bilen Müşteri Hizmetleri Temsilcisi', [...spoken, 'german']), false);
  assert.equal(needsOtherLanguage('İngilizce Bilen Müşteri Temsilcisi', ['turkish']), true);
});

test('screen drops easy-lane work in another language but keeps other lanes', () => {
  const job = (title: string): RawJob => ({
    source: 'himalayas', externalId: '1', company: 'Acme', title, location: 'Worldwide', remote: true,
    url: 'https://example.com', description: '', salary: null, postedAt: null,
  });
  assert.deepEqual(screen(job('Customer Support Representative (Italian Desk)'), config), { skip: 'language' });
  assert.partialDeepStrictEqual(screen(job('Turkish Language Specialist – AI Trainer'), config), { lane: 'easy' });
  assert.partialDeepStrictEqual(screen(job('Senior Backend Engineer (German speaking)'), config), { lane: 'core' });
});

test('screen names why a posting is left out', () => {
  const job = (over: Partial<RawJob>): RawJob => ({
    source: 'greenhouse', externalId: '1', company: 'Acme', title: 'Backend Engineer', location: 'Remote - EMEA', remote: null,
    url: 'https://example.com', description: '', salary: null, postedAt: null, ...over,
  });
  assert.equal('lane' in screen(job({}), config), true);
  assert.deepEqual(screen(job({ location: 'San Francisco, CA' }), config), { skip: 'location' });
  assert.deepEqual(screen(job({ title: 'Office Coordinator' }), config), { skip: 'title' });
  assert.deepEqual(screen(job({ source: 'freehire', postedAt: '2000-01-01T00:00:00.000Z' }), config), { skip: 'stale' });
  assert.deepEqual(screen(job({ location: 'Adana, İş Yerinde', remote: false }), config), { skip: 'location' });
  assert.ok('lane' in screen(job({ location: 'Adana, İş Yerinde', remote: false }), { ...config, homeCity: 'Adana' }));
});

test('a title in Turkish capitals reads like the same title in lowercase', () => {
  for (const [title, lane] of [['YAZILIM UZMANI', 'core'], ['IT UZMANI', 'diploma'], ['ÇAĞRI MERKEZİ', 'easy']]) assert.equal(laneHint(title as string, config), lane, title);
  assert.equal(needsOtherLanguage('FRANSIZCA MÜŞTERİ TEMSİLCİSİ', ['turkish', 'english']), true);
});

test('isBlocked knows a company by its Turkish legal name and by a board name with underscores', () => {
  const blocked = (company: string) => isBlocked({ company, url: 'https://jobs.example/1' }, ['Acme']);
  for (const name of ['Acme Yazılım Anonim Şirketi', 'ACME YAZILIM LİMİTED ŞİRKETİ', 'Acme A.Ş.', 'Acme Bilişim Teknolojileri Ltd. Şti.', 'Acme Ltd.Şti', 'Acme_Managed_Posts']) assert.ok(blocked(name), name);
  for (const name of ['Acme Yazılım Evi', 'Acme Data A.Ş.', 'Acmeon_Posts']) assert.ok(!blocked(name), name);
});

test('needsForeignPermit does not count a permit that is not needed', () => {
  for (const text of ['EU work permit not required.', 'An EU work permit is not needed.', "US work authorization isn't necessary."]) assert.ok(!needsForeignPermit(text), text);
  for (const text of ['EU work permit is not required. EU citizenship is a must.', 'EU work permit required, visa support not needed.', 'US work authorization is required.']) assert.ok(needsForeignPermit(text), text);
});
