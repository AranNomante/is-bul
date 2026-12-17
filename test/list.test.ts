import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formLabel, listTable, shortSummary } from '../src/list.ts';

const row = { id: 'hn:1', source: 'hn', company: 'Acme', title: 'Backend | Platform', url: 'https://acme.example', direct: 1, apply_questions: null, status: 'evaluated', lane: 'core', score: 80, remote: 'eligible', verdict: 'apply', summary: 'Fits.\nNo gaps.', posted: '2026-12-01', age_days: 14 };

test('listTable numbers the rows, escapes pipes, links each posting and marks those over 30 days old', () => {
  assert.equal(
    listTable([row, { ...row, id: 'hn:2', title: 'Backend [EMEA]', url: 'https://acme.example/jobs/1 (new)', apply_questions: 2, score: 70, age_days: 31 }]),
    [
      '| # | Score | Verdict | Posting | Form | Remote | Age | Summary | Id |',
      '|---|---|---|---|---|---|---|---|---|',
      '| 1 | 80 | apply | [Acme - Backend \\| Platform](https://acme.example) | direct | eligible | 14d | Fits. | hn:1 |',
      '| 2 | 70 | apply | [Acme - Backend \\[EMEA\\]](https://acme.example/jobs/1%20%28new%29) | 2 questions | eligible | 31d (old) | Fits. | hn:2 |',
    ].join('\n'),
  );
});

test('formLabel says what applying takes', () => {
  assert.equal(formLabel({ source: 'freehire', direct: 0, apply_questions: 3 }), 'your link');
  assert.equal(formLabel({ source: 'freehire', direct: 1, apply_questions: 0 }), '0 questions');
  assert.equal(formLabel({ source: 'freehire', direct: 1, apply_questions: 1 }), '1 question');
  assert.equal(formLabel({ source: 'ashby', direct: 1, apply_questions: null }), 'direct');
  assert.equal(formLabel({ source: 'kariyer', direct: 1, apply_questions: null }), 'email');
});

test('shortSummary keeps the first sentence, at most 160 characters', () => {
  assert.equal(shortSummary('Pays 75,000-100,000 USD.\nOne gap.'), 'Pays 75,000-100,000 USD.');
  assert.equal(shortSummary('No full stop here'), 'No full stop here');
  const long = shortSummary(`${'word '.repeat(50)}end.`);
  assert.equal(long.length, 160);
  assert.match(long, /\.\.\.$/);
});
