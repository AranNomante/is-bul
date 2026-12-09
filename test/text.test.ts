import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dedupeKey, fixMojibake, htmlToText, mergeLocations, toIso } from '../src/text.ts';

test('htmlToText unescapes Greenhouse content and keeps list items', () => {
  const html = '&lt;p&gt;Tom &amp;amp; Jerry&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Node.js&lt;/li&gt;&lt;li&gt;PostgreSQL&lt;/li&gt;&lt;/ul&gt;';
  assert.equal(htmlToText(html), 'Tom & Jerry\n\n- Node.js\n- PostgreSQL');
});

test('htmlToText turns HN paragraph tags into blank lines', () => {
  assert.equal(htmlToText('Acme | Backend Engineer | Remote<p>We build &#x2F;things&#x27;s'), "Acme | Backend Engineer | Remote\n\nWe build /things's");
});

test('fixMojibake repairs UTF-8 read as Latin-1 and leaves real text alone', () => {
  assert.equal(fixMojibake('the worldâ\u0080\u0099s'), 'the world’s');
  assert.equal(fixMojibake('Ã¼ber'), 'über');
  assert.equal(fixMojibake('Müşteri temsilcisi'), 'Müşteri temsilcisi');
});

test('dedupeKey ignores legal suffixes, case and Turkish letters', () => {
  assert.equal(dedupeKey('Acme Data, Inc.', 'Senior Backend Engineer'), dedupeKey('Acme data', 'senior backend engineer'));
  assert.equal(dedupeKey('İnsider A.Ş.', 'Yazılım Mühendisi'), 'insider:yazilim-muhendisi');
});

test('dedupeKey does not depend on the city, so one role in many cities has one key', () => {
  assert.equal(dedupeKey('Acme', 'Backend Engineer'), dedupeKey('Acme Inc.', 'Backend Engineer'));
});

test('dedupeKey keeps different companies and different titles apart', () => {
  assert.notEqual(dedupeKey('Acme', 'Backend Engineer'), dedupeKey('Globex', 'Backend Engineer'));
  assert.notEqual(dedupeKey('Acme', 'Backend Engineer'), dedupeKey('Acme', 'Frontend Engineer'));
});

test('mergeLocations lists each city once, ignoring case', () => {
  assert.equal(mergeLocations('Istanbul', 'Ankara'), 'Istanbul; Ankara');
  assert.equal(mergeLocations('Istanbul; Ankara', 'ankara'), 'Istanbul; Ankara');
  assert.equal(mergeLocations('Istanbul', 'Istanbul'), 'Istanbul');
  assert.equal(mergeLocations('Istanbul', ''), 'Istanbul');
  assert.equal(mergeLocations('', 'Izmir'), 'Izmir');
});

test('toIso treats zone-less timestamps as UTC', () => {
  assert.equal(toIso('2026-12-04T16:53:08'), '2026-12-04T16:53:08.000Z');
  assert.equal(toIso('2026-12-06T06:00:05+00:00'), '2026-12-06T06:00:05.000Z');
  assert.equal(toIso('nonsense'), null);
});
