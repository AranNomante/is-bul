import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ageToIso, pageUrl, parseKariyerDetail, parseKariyerList } from '../src/sources/kariyer.ts';

const fixture = (name: string): string => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

test('parseKariyerList reads the job cards and drops repeated sponsored cards', () => {
  const cards = parseKariyerList(fixture('kariyer-list.html'));
  assert.equal(cards.length, 6);
  assert.equal(new Set(cards.map((c) => c.id)).size, 6);

  const backend = cards.find((c) => c.id === '4593987');
  assert.deepEqual(backend, {
    id: '4593987',
    path: '/is-ilani/ornek-otelcilik-kidemli-backend-yazilim-gelistirici-azure-4593987',
    title: 'Kıdemli Backend Yazılım Geliştirici (Azure)',
    company: 'ÖRNEK OTELCİLİK A.Ş.',
    location: 'İzmir',
    workModel: 'İş Yerinde',
    workType: 'Tam zamanlı',
    sector: 'Turizm',
    age: '3 gün',
  });

  const remote = cards.find((c) => c.id === '4605457');
  assert.equal(remote?.location, '');
  assert.equal(remote?.workModel, 'Uzaktan / Remote');
  assert.equal(cards.find((c) => c.id === '2199540')?.location, 'İzmir +62 il daha');
  assert.equal(cards.find((c) => c.id === '4238085')?.location, 'İstanbul (Tümü)');
});

test('parseKariyerDetail reads the posting text, the candidate criteria and the date', () => {
  const d = parseKariyerDetail(fixture('kariyer-detail.html'));
  assert.equal(d.postedAt, '2026-12-04T00:00:00.000Z');
  assert.match(d.description, /^İzmir - Alsancak Oteller bölgesinde/);
  assert.match(d.description, /En az 5 yıl backend geliştirme/);
  assert.match(d.description, /Aday Kriterleri/);
  assert.doesNotMatch(d.description, /[<>]/);
});

test('parseKariyerDetail returns an empty description for an unknown layout', () => {
  assert.deepEqual(parseKariyerDetail('<html><title>x</title></html>'), { description: '', postedAt: null });
});

test('ageToIso turns relative ages into times', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  assert.equal(ageToIso('3 gün', now), '2026-12-04T12:00:00.000Z');
  assert.equal(ageToIso('10 saat', now), '2026-12-07T02:00:00.000Z');
  assert.equal(ageToIso('Bugün', now), null);
});

test('pageUrl adds the page number after page 1', () => {
  assert.equal(pageUrl('/is-ilanlari?kw=backend', 1), '/is-ilanlari?kw=backend');
  assert.equal(pageUrl('/is-ilanlari?kw=backend', 3), '/is-ilanlari?kw=backend&cp=3');
  assert.equal(pageUrl('/is-ilanlari/remote', 2), '/is-ilanlari/remote?cp=2');
});
