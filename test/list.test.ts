import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listTable, shortSummary } from '../src/list.ts';

const row = { id: 'hn:1', company: 'Acme', title: 'Backend | Platform', url: 'https://acme.example', status: 'evaluated', lane: 'core', score: 80, remote: 'eligible', verdict: 'apply', summary: 'Fits.\nNo gaps.', posted: '2026-12-01', age_days: 14 };

test('listTable numbers the rows, escapes pipes and marks postings over 30 days old', () => {
  assert.equal(
    listTable([row, { ...row, id: 'hn:2', score: 70, age_days: 31 }]),
    [
      '| # | Score | Verdict | Posting | Remote | Age | Summary | Id |',
      '|---|---|---|---|---|---|---|---|',
      '| 1 | 80 | apply | Acme - Backend \\| Platform | eligible | 14d | Fits. | hn:1 |',
      '| 2 | 70 | apply | Acme - Backend \\| Platform | eligible | 31d (old) | Fits. | hn:2 |',
    ].join('\n'),
  );
});

test('shortSummary keeps the first sentence, at most 160 characters', () => {
  assert.equal(shortSummary('Pays 75,000-100,000 USD.\nOne gap.'), 'Pays 75,000-100,000 USD.');
  assert.equal(shortSummary('No full stop here'), 'No full stop here');
  const long = shortSummary(`${'word '.repeat(50)}end.`);
  assert.equal(long.length, 160);
  assert.match(long, /\.\.\.$/);
});
