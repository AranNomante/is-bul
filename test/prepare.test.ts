import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerPrompts, nextStep, type Picked } from '../src/prepare.ts';

const picked = (p: Partial<Picked>): Picked => ({
  flagged: false, closed: false, form: { questions: [] }, hiringEmail: false, answers: 'none', emailWritten: false, ...p,
});
const asks = (label: string) => ({ questions: [{ label, required: true, type: 'text' }] });
const strict = { skipVideo: true, skipPermit: true };

test('nextStep: what rules a posting out comes first, and only by the owner\'s own rules', () => {
  assert.deepEqual(nextStep(picked({ closed: true, form: 'unread' }), strict), { out: 'closed', look: [] });
  const video = asks('Upload a video introducing yourself');
  assert.equal(nextStep(picked({ form: video }), strict).out, 'video');
  assert.deepEqual(nextStep(picked({ form: video }), {}), { step: 'answers', look: ['Upload a video introducing yourself'] });
});

test('nextStep: a form nobody read is read first, a flagged posting reaches no agent', () => {
  assert.equal(nextStep(picked({ form: 'unread' }), strict).step, 'browser');
  assert.equal(nextStep(picked({ form: 'owner link' }), strict).step, 'owner link');
  assert.equal(nextStep(picked({ form: 'company' }), strict).step, 'company');
  assert.equal(nextStep(picked({ form: 'company', flagged: true }), strict).step, 'yes to the flag');
  assert.equal(nextStep(picked({ form: asks('Why Acme?'), flagged: true }), strict).step, 'yes to the flag');
  assert.equal(nextStep(picked({ form: 'unread', flagged: true }), strict).step, 'browser');
});

test('nextStep: answers are written only for a form that asks something, or for an email', () => {
  assert.equal(nextStep(picked({ form: asks('Why Acme?') }), strict).step, 'answers');
  assert.equal(nextStep(picked({ form: asks('Email') }), strict).step, 'ready');
  assert.equal(nextStep(picked({ form: asks('Email'), hiringEmail: true }), strict).step, 'answers');
  assert.equal(nextStep(picked({ form: { text: 'https://acme.example/1\nOnly the usual fields' } }), strict).step, 'ready');
});

test('nextStep: what an earlier run wrote is kept, but only for what this form needs', () => {
  const form = asks('Why Acme?');
  assert.equal(nextStep(picked({ form, answers: 'this form' }), strict).step, 'answered');
  assert.equal(nextStep(picked({ form, answers: 'this form' }), { ...strict, tailor: true }).step, 'answers');
  assert.equal(nextStep(picked({ form, answers: 'another form' }), strict).step, 'another form');
  assert.equal(nextStep(picked({ form, emailWritten: true }), strict).step, 'answers');
  assert.equal(nextStep(picked({ form: asks('Email'), hiringEmail: true, emailWritten: true }), strict).step, 'answered');
  assert.equal(nextStep(picked({ form: { text: 'Apply by email: ik@acme.example' }, emailWritten: true }), strict).step, 'answered');
});

test('nextStep: a CV to tailor is never "nothing to write"; a company without an address is', () => {
  const usual = picked({ form: { text: 'https://acme.example/1\nOnly the usual fields' } });
  assert.equal(nextStep(usual, { ...strict, tailor: true }).step, 'answers');
  assert.equal(nextStep(picked({ form: { text: 'No email found: apply through kariyer.net\nWebsite: none found' } }), strict).step, 'ready');
  assert.equal(nextStep(picked({ form: { text: 'Apply by email: ik@acme.example' } }), strict).step, 'answers');
});

test('nextStep: a page from the browser never rules a posting out by itself', () => {
  const next = nextStep(picked({ form: { text: 'https://acme.example/1\nWhy Acme?\nRecord a video about yourself' } }), strict);
  assert.deepEqual(next, { step: 'answers', look: ['Record a video about yourself'] });
});

test('answerPrompts: at most five postings per agent', () => {
  const prompts = answerPrompts(Array.from({ length: 6 }, (_, i) => ({ fid: `hn_${i}`, formFile: `f${i}.txt` })));
  assert.deepEqual(prompts.map((p) => p.split('\n').length), [6, 2]);
  assert.equal(prompts[1], 'CV: general. CV text: none. Reply: short.\nPosting: data/tmp/apply-hn_5.json. Form: f5.txt. Output folder: out/hn_5.');
});
