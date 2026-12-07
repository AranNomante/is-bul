import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHnComment } from '../src/sources/hn.ts';

test('parseHnComment reads the usual "Company | Role | Location" header', () => {
  const p = parseHnComment('Acme Corp (https:&#x2F;&#x2F;acme.dev) | Senior Backend Engineer | REMOTE (EU) | €90k<p>We build databases.');
  assert.equal(p.company, 'Acme Corp');
  assert.equal(p.title, 'Senior Backend Engineer');
  assert.match(p.location, /REMOTE \(EU\)/);
  assert.match(p.description, /We build databases\./);
});

test('parseHnComment uses the whole first line as location text when there are no pipes', () => {
  const p = parseHnComment('We are hiring remote engineers in Europe.<p>Details follow.');
  assert.equal(p.location, 'We are hiring remote engineers in Europe.');
});
