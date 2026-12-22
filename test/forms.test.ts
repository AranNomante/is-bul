import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formHost, formPage, openQuestions, parseLeverForm, permitQuestion, recruiteeQuestions, videoQuestion } from '../src/sources/forms.ts';

test('openQuestions leaves out the usual fields, uploads, notices and voluntary surveys', () => {
  const q = (label: string, type = 'text', voluntary = false) => ({ label, required: true, type, ...(voluntary ? { voluntary } : {}) });
  const usual = ['First Name', 'Full name', 'Email', 'E-mail address:', 'Phone', 'Resume/CV', 'Cover Letter', 'LinkedIn Profile', 'LinkedIn URL', 'GitHub URL', 'Other website', 'Current location', 'Current company', 'Location (City)', 'Website *', 'Additional information'];
  assert.deepEqual(openQuestions(usual.map((l) => q(l))), []);
  assert.deepEqual(openQuestions([q('Portfolio of work', 'input_file/textarea'), q('Who can apply', 'info'), q('Gender', 'select', true)]), []);
  const open = ['Why Acme?', 'Name one thing you built', 'What are your salary expectations?', 'Do you need visa sponsorship?', 'Company size you prefer', 'How did you hear about us?'];
  assert.deepEqual(openQuestions(open.map((l) => q(l))).map((x) => x.label), open);
});

test('formHost knows Greenhouse jobs, Lever postings and Recruitee offers only', () => {
  assert.equal(formHost('https://job-boards.greenhouse.io/acme/jobs/123'), 'greenhouse');
  assert.equal(formHost('https://job-boards.eu.greenhouse.io/acme/jobs/123?gh_src=x'), 'greenhouse');
  assert.equal(formHost('https://job-boards.greenhouse.io/acme'), null);
  assert.equal(formHost('https://jobs.lever.co/acme/1234-abcd'), 'lever');
  assert.equal(formHost('https://jobs.eu.lever.co/acme/1234-abcd/apply'), 'lever');
  assert.equal(formHost('https://jobs.lever.co/acme'), null);
  assert.equal(formHost('https://acme.recruitee.com/o/backend-engineer'), 'recruitee');
  assert.equal(formHost('https://acme.recruitee.com/'), null);
  assert.equal(formHost('https://jobs.ashbyhq.com/acme/1'), null);
  assert.equal(formHost('not a url'), null);
});

test("formPage gives the form's own page where the board has one, and the posting's link elsewhere", () => {
  assert.equal(formPage('https://jobs.ashbyhq.com/acme/1?utm_source=x'), 'https://jobs.ashbyhq.com/acme/1/application');
  assert.equal(formPage('https://jobs.ashbyhq.com/acme/1/application'), 'https://jobs.ashbyhq.com/acme/1/application');
  assert.equal(formPage('https://www.careers-page.com/acme/job/AB12'), 'https://www.careers-page.com/acme/job/AB12/apply');
  assert.equal(formPage('https://acme.breezy.hr/p/ab12'), 'https://acme.breezy.hr/p/ab12/apply');
  assert.equal(formPage('https://acme.jobs.personio.com/job/12'), 'https://acme.jobs.personio.com/job/12/apply');
  assert.equal(formPage('https://acme.jobs.personio.de/job/12?language=en'), 'https://acme.jobs.personio.de/job/12/apply');
  assert.equal(formPage('https://apply.workable.com/acme/j/AB12/'), 'https://apply.workable.com/acme/j/AB12/apply/');
  assert.equal(formPage('https://careers.acme.example/jobs/123'), 'https://careers.acme.example/jobs/123/applications/new');
  for (const same of ['https://acme.bamboohr.com/careers/12', 'https://app.dover.com/apply/acme/1', 'https://acme.example/job/x/123/']) assert.equal(formPage(same), same);
});

test('permitQuestion finds a required question on a permit or residence abroad', () => {
  const q = (label: string, required: boolean) => ({ label, required, type: 'select', options: ['Yes', 'No'] });
  const asks = q('Are you legally authorized to work in the United States?', true);
  assert.equal(permitQuestion([q('Why Acme?', true), asks]), asks);
  assert.equal(permitQuestion([q('Are you legally authorized to work in the United States?', false), q('Will you need visa sponsorship?', true)]), undefined);
});

test('videoQuestion finds a request for a video, required or not, and not a question about video work', () => {
  const q = (label: string, type = 'textarea', description?: string) => ({ label, required: false, type, ...(description ? { description } : {}) });
  for (const asks of [
    q('Share a short video (max 3 minutes) on why you want to join. This step is optional.'),
    q('Video introduction', 'file'),
    q('Record Video', 'video'),
    q('Tell us about yourself', 'text', 'Paste a Loom link.'),
  ]) {
    assert.equal(videoQuestion([q('Why Acme?'), asks]), asks, asks.label);
  }
  assert.equal(videoQuestion([q('Describe your experience with video streaming'), q('Upload your CV', 'file', 'We build a video platform.')]), undefined);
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
