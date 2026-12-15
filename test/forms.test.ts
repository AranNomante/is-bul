import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formHost, parseLeverForm, recruiteeQuestions } from '../src/sources/forms.ts';

test('formHost knows Lever postings and Recruitee offers only', () => {
  assert.equal(formHost('https://jobs.lever.co/acme/1234-abcd'), 'lever');
  assert.equal(formHost('https://jobs.eu.lever.co/acme/1234-abcd/apply'), 'lever');
  assert.equal(formHost('https://jobs.lever.co/acme'), null);
  assert.equal(formHost('https://acme.recruitee.com/o/backend-engineer'), 'recruitee');
  assert.equal(formHost('https://acme.recruitee.com/'), null);
  assert.equal(formHost('https://jobs.ashbyhq.com/acme/1'), null);
  assert.equal(formHost('not a url'), null);
});

const card = (fields: unknown[]) =>
  `<input type="hidden" value="${JSON.stringify({ text: 'Questions', fields }).replace(/"/g, '&quot;')}" name="cards[c1][baseTemplate]">`;

test('parseLeverForm reads the standard fields, the custom cards, the additional box and the EEO survey', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ text: `University ${i}` }));
  const html = `<ul>
    <li class="application-question resume"><label><div class="application-label">Resume/CV <span class="required">✱</span></div><div class="application-field"><input type="file" name="resume"></div></label></li>
    <li class="application-question"><label><div class="application-label">Full name<span class="required">✱</span></div><div class="application-field"><input type="text" name="name" required></div></label></li>
    <li class="application-question"><label><div class="application-label">Phone</div><div class="application-field"><input type="text" name="phone"></div></label></li>
    <li class="application-question custom-question"><label><div class="application-label">Why Acme?</div><textarea name="cards[c1][field0]"></textarea></label></li>
  </ul>
  ${card([
    { type: 'textarea', text: 'Why Acme?', required: true },
    { type: 'multiple-choice', text: 'Do you need sponsorship?', required: true, options: [{ text: 'Yes' }, { text: 'No' }] },
    { type: 'dropdown', text: 'University', required: false, options: many },
    { type: 'text', required: false },
  ])}
  <textarea placeholder="Add a cover letter or anything else you want to share." name="comments" id="additional-information"></textarea>
  <select name="eeo[gender]"></select>`;
  assert.deepEqual(parseLeverForm(html), [
    { label: 'Resume/CV', required: true, type: 'file' },
    { label: 'Full name', required: true, type: 'text' },
    { label: 'Phone', required: false, type: 'text' },
    { label: 'Why Acme?', required: true, type: 'textarea' },
    { label: 'Do you need sponsorship?', required: true, type: 'multiple-choice', options: ['Yes', 'No'] },
    { label: 'University', required: false, type: 'dropdown', description: '60 options, too many to list: pick in the form' },
    { label: 'Additional information', required: false, type: 'textarea', description: 'Add a cover letter or anything else you want to share.' },
    { label: 'EEO survey: gender', required: false, type: 'select', voluntary: true },
  ]);
});

test('recruiteeQuestions lists the built-in fields its options switch on, then its own questions', () => {
  const questions = recruiteeQuestions({
    options_phone: 'required',
    options_photo: 'off',
    options_cv: 'optional',
    options_cover_letter: 'off',
    locations_question: 'Preferred location?',
    locations_question_required: true,
    locations_question_type: 'single_choice',
    locations: [{ name: 'Remote' }],
    open_questions: [
      { body: '<p>Only <strong>EU</strong> residents.</p>', kind: 'infobox', required: false },
      { body: 'Notice period?', kind: 'string', required: true },
      { body: 'Visa?', kind: 'single_choice', required: true, open_question_options: [{ body: 'EU citizen' }, { body: 'Other' }] },
    ],
  });
  assert.deepEqual(questions, [
    { label: 'Full name', required: true, type: 'text' },
    { label: 'Email', required: true, type: 'text' },
    { label: 'Phone', required: true, type: 'text' },
    { label: 'CV', required: false, type: 'file' },
    { label: 'Preferred location?', required: true, type: 'single_choice', options: ['Remote'] },
    { label: 'Information', required: false, type: 'info', description: 'Only EU residents.' },
    { label: 'Notice period?', required: true, type: 'string' },
    { label: 'Visa?', required: true, type: 'single_choice', options: ['EU citizen', 'Other'] },
  ]);
});
