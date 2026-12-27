import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applySheet, formAnswers, sheetFiles } from '../src/sheet.ts';

function withFolder(name: string, files: Record<string, string>, run: (folder: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-sheet-'));
  const folder = join(dir, name);
  mkdirSync(folder);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
  try {
    run(folder);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const job = { id: 'ashby:acme:1', company: 'Acme', title: 'Backend Engineer', url: 'https://jobs.ashbyhq.com/acme/1', status: 'evaluated' };

test('applySheet lists the files as links, the form page, the missing PDFs and the check-before-sending part', () => {
  const files = {
    'cv.md': '# Ada',
    'cover-letter.md': 'Dear Acme',
    'Ada-Lovelace-CV.pdf': '%PDF',
    'form.md': 'Cover letter: optional.\nForm: https://jobs.ashbyhq.com/acme/1/application\n1. Why Acme? Because.',
    'notes.md': '## Posting\nAcme\n## Check before sending\n- Confirm the dates.\n### Detail\nKept.\n## Review\nTwo edits.',
  };
  withFolder('ashby_acme_1', files, (folder) => {
    const lines = applySheet(folder, 'out/ashby_acme_1', job);
    assert.deepEqual(lines.slice(0, 8), [
      'Acme - Backend Engineer',
      'Apply at: https://jobs.ashbyhq.com/acme/1',
      'Form: https://jobs.ashbyhq.com/acme/1/application',
      'Folder: [out/ashby_acme_1/](out/ashby_acme_1/)',
      'Upload: [Ada-Lovelace-CV.pdf](out/ashby_acme_1/Ada-Lovelace-CV.pdf)',
      'To edit: [cv.md](out/ashby_acme_1/cv.md), [cover-letter.md](out/ashby_acme_1/cover-letter.md)',
      'To read: [form.md](out/ashby_acme_1/form.md), [notes.md](out/ashby_acme_1/notes.md)',
      'Missing or out of date: the cover letter PDF; make them with node src/cli.ts pdf ashby:acme:1',
    ]);
    const text = lines.join('\n');
    assert.match(text, /--- form\.md\nCover letter: optional\./);
    assert.match(text, /--- notes\.md, check before sending\n- Confirm the dates\.\n### Detail\nKept\.\n\nAfter applying/);
    assert.doesNotMatch(text, /Two edits/);
  });
});

test('applySheet reads the Turkish heading, shows email.txt, and says when there is no cover letter', () => {
  const files = {
    'cv.md': '# Ada',
    'cv.pdf': '%PDF',
    'email.md': 'To: ik@acme.example',
    'email.txt': 'To: ik@acme.example\nSubject: Başvuru',
    'notes.md': '## İlan\nAcme\n## Göndermeden önce kontrol et\n- Tarihleri doğrula.',
  };
  withFolder('kariyer_1', files, (folder) => {
    const text = applySheet(folder, 'out/kariyer_1', { ...job, id: 'kariyer:1', status: 'applied' }).join('\n');
    assert.match(text, /No cover letter: the form does not ask for one/);
    assert.match(text, /--- email\.txt, to send from your own mail\nTo: ik@acme\.example\nSubject: Başvuru/);
    assert.match(text, /--- notes\.md, check before sending\n- Tarihleri doğrula\.$/);
    assert.doesNotMatch(text, /Missing|After applying/);
  });
});

test('applySheet does not offer the PDF of a cover letter that was deleted', () => {
  const files = { 'cv.md': '# Ada', 'Ada-Lovelace-CV.pdf': '%PDF', 'Ada-Lovelace-Cover-Letter.pdf': '%PDF' };
  withFolder('ashby_acme_1', files, (folder) => {
    assert.ok(applySheet(folder, 'out/x', job).includes('Upload: [Ada-Lovelace-CV.pdf](out/x/Ada-Lovelace-CV.pdf)'));
  });
});

test('sheetFiles writes the sheet with links relative to the folder and keeps a few lines for the session', () => {
  const files = {
    'cv.md': '# Ada',
    'Ada-Lovelace-CV.pdf': '%PDF',
    'cover-letter.md': 'Dear Acme',
    'email.md': 'To: hr@acme.example',
    'email.txt': 'To: hr@acme.example\nSubject: Application: Backend Engineer\nAttach: Ada-Lovelace-CV.pdf\n\nHello',
    'form.md': '# Form: Acme\nForm: https://jobs.ashbyhq.com/acme/1/application\n\nUpload the CV at https://jobs.ashbyhq.com/acme/1/application.\n\n### Full Name, Email (required)\nfrom config.json contact\n\n### Privacy consent (required)\n\n### Why Acme?\nBecause.\n\n### Favourite tool (required, assumed)\nGit.\n\n### Start date\nOWNER DECIDES: pick a day.\n\n## Check before sending\n- Read the terms.',
    'notes.md': '## Check before sending\n- Confirm the dates.',
  };
  withFolder('ashby_acme_1', files, (folder) => {
    const { markdown, brief } = sheetFiles(folder, 'out/ashby_acme_1', job);
    assert.match(markdown, /^Acme - Backend Engineer\n/);
    assert.doesNotMatch(markdown, /Folder:/);
    assert.match(markdown, /Missing or out of date: the cover letter PDF; make them with node src\/cli\.ts pdf ashby:acme:1/);
    assert.match(markdown, /Upload: \[Ada-Lovelace-CV\.pdf\]\(\.\/Ada-Lovelace-CV\.pdf\)/);
    assert.match(markdown, /## Email, to send from your own mail\nTo: hr@acme\.example/);
    // Answers only: no obvious fields, statements, file links to edit or check lists.
    assert.match(markdown, /### Why Acme\?\nBecause\.\n\n### Favourite tool \(required, assumed\)\nGit\./);
    assert.doesNotMatch(markdown, /Full Name|consent|To edit|To read|Check before|Confirm the dates|After applying/);
    assert.deepEqual(brief, [
      'Acme - Backend Engineer',
      'Apply at: https://jobs.ashbyhq.com/acme/1',
      'Form: https://jobs.ashbyhq.com/acme/1/application',
      'Upload: [Ada-Lovelace-CV.pdf](out/ashby_acme_1/Ada-Lovelace-CV.pdf)',
      'Missing or out of date: the cover letter PDF; make them with node src/cli.ts pdf ashby:acme:1',
      'Email: to hr@acme.example, subject "Application: Backend Engineer"',
      'What to send: Upload the CV at https://jobs.ashbyhq.com/acme/1/application.',
      'Assumed, check these: Favourite tool (required, assumed)',
      'NO ANSWER YET: Start date',
      'Read first: [notes.md](out/ashby_acme_1/notes.md)',
      'Sheet: [sheet.md](out/ashby_acme_1/sheet.md)',
    ]);
  });
});

test('sheetFiles keeps the pdf command of a folder that is no stored posting runnable from the repository root', () => {
  withFolder('general', { 'cv.md': '# Ada' }, (folder) => {
    const { markdown } = sheetFiles(folder, 'out/general');
    assert.match(markdown, /Missing or out of date: the CV PDF; make them with node src\/cli\.ts pdf out\/general/);
  });
});

test("applySheet sends the owner to the employer's page, names the source, and shows the general CV's ready answers", () => {
  const found = { ...job, id: 'freehire:x', url: 'https://freehire.me/jobs/x', apply_url: 'https://jobs.ashbyhq.com/acme/1' };
  withFolder('freehire_x', { 'cv.md': '# Ada', 'Ada-Lovelace-CV.pdf': '%PDF', 'answers.md': 'Notice period: OWNER DECIDES' }, (folder) => {
    const text = applySheet(folder, 'out/freehire_x', found).join('\n');
    assert.match(text, /^Acme - Backend Engineer\nApply at: https:\/\/jobs\.ashbyhq\.com\/acme\/1\nFound on: https:\/\/freehire\.me\/jobs\/x\n/);
    assert.match(text, /--- answers\.md, ready answers for what forms usually ask\nNotice period: OWNER DECIDES/);
    // Nobody read this form, so the sheet does not say what it asks for.
    assert.doesNotMatch(text, /No cover letter/);
    writeFileSync(join(folder, 'form.md'), 'Cover letter: not asked.');
    assert.doesNotMatch(applySheet(folder, 'out/freehire_x', found).join('\n'), /--- answers\.md/);
  });
});

test('sheetFiles fills contact answers and drops source notes and owner markers', () => {
  const form = '# Form: Acme\n\nCover letter: not asked. Form: https://acme.example/apply\n\n### First Name\nFrom config.json contact.\n\n### LinkedIn URL\nRequired. From config.json contact.\n\n### GitHub\nFrom config.json contact.\n\n### City\nSpringfield\nSource: profile.';
  withFolder('ashby_acme_1', { 'form.md': form }, (folder) => {
    const { markdown, brief } = sheetFiles(folder, 'out/ashby_acme_1', job, { name: 'Ada Lovelace', linkedin: 'linkedin.com/in/ada' });
    assert.match(markdown, /### LinkedIn URL\nlinkedin\.com\/in\/ada\n/);
    assert.doesNotMatch(markdown, /First Name|Source:|config\.json/);
    // A detail that config.json does not hold is named, not a placeholder to copy.
    assert.ok(brief.includes('NO ANSWER YET: GitHub'));
    assert.ok(brief.includes('What to send: Cover letter: not asked.'));
  });
  const answers = '### Years with each tool\n- Node.js: 6\n- OWNER DECIDES: Docker\n\n### Why this role?\nI build backends.\nAdd: one sentence on the company.\n\nNotice period: OWNER DECIDES';
  withFolder('ashby_acme_2', { 'answers.md': answers }, (folder) => {
    const { markdown } = sheetFiles(folder, 'out/ashby_acme_2', job);
    assert.match(markdown, /- Node\.js: 6\n\n### Why this role\?\nI build backends\.\n\nNotice period: \n/);
    // The form was read and asks only for the usual fields: no ready answers to wade through, only the links.
    const known = sheetFiles(folder, 'out/ashby_acme_2', job, { github: 'github.com/ada' }, true).markdown;
    assert.match(known, /Nothing to answer beyond the usual fields\.\nGitHub: github\.com\/ada\n$/);
    assert.doesNotMatch(known, /Node\.js/);
  });
});

test('a PDF or email older than its Markdown is not offered to send', () => {
  const files = { 'cv.md': '# Ada', 'Ada-Lovelace-CV.pdf': '%PDF', 'cover-letter.md': 'Dear Acme', 'Ada-Lovelace-Cover-Letter.pdf': '%PDF', 'email.md': 'To: hr@acme.example', 'email.txt': 'To: hr@acme.example\n\nOLD' };
  withFolder('ashby_acme_1', files, (folder) => {
    const at = (file: string, second: number) => utimesSync(join(folder, file), second, second);
    const sources = ['cv.md', 'cover-letter.md', 'email.md'];
    for (const f of sources) at(f, 100);
    for (const f of ['Ada-Lovelace-CV.pdf', 'Ada-Lovelace-Cover-Letter.pdf', 'email.txt']) at(f, 200);
    const both = () => {
      const { markdown, brief } = sheetFiles(folder, 'out/ashby_acme_1', job);
      return [applySheet(folder, 'out/ashby_acme_1', job).join('\n'), `${markdown}${brief.join('\n')}`];
    };
    for (const text of both()) assert.match(text, /Upload: \[Ada-Lovelace-CV\.pdf\].*\[Ada-Lovelace-Cover-Letter\.pdf\][\s\S]*OLD/);
    for (const f of sources) at(f, 300);
    for (const text of both()) {
      assert.doesNotMatch(text, /Upload|OLD/);
      assert.match(text, /Missing or out of date: the CV PDF, the cover letter PDF, email\.txt; make them with node src\/cli\.ts pdf ashby:acme:1/);
    }
  });
});

test('formAnswers takes a contact detail only for the question that asks for it', () => {
  const part = (heading: string) => `### ${heading} (required)\nfrom config.json contact\n\n`;
  const form = ['Add your Telegram nickname', 'First and last name', 'Your full legal name, as in your passport', 'Preferred first name to use'].map(part).join('');
  assert.deepEqual(formAnswers(form, { name: 'Ada Lovelace' }).answers, [
    ['First and last name', 'Ada Lovelace'],
    ['Your full legal name, as in your passport', 'Ada Lovelace'],
    ['Preferred first name to use', 'Ada'],
  ]);
  withFolder('ashby_acme_1', { 'form.md': form }, (folder) => {
    assert.ok(sheetFiles(folder, 'out/ashby_acme_1', job, { name: 'Ada Lovelace' }).brief.includes('NO ANSWER YET: Add your Telegram nickname (required)'));
  });
});

test('formAnswers keeps a question about privacy and an answer with a line that starts with #, and leaves out consents', () => {
  const part = (heading: string, answer: string) => `### ${heading} (required)\n${answer}\n\n`;
  const form = ['Privacy', 'Privacy policy', 'Privacy acknowledgement', 'Data processing consent'].map((h) => part(h, 'Yes')).join('') + part('Your experience with data privacy rules', 'Deletion jobs.') + part('Why Acme?', 'Two reasons:\n#1 the product\n#2 the team');
  assert.deepEqual(formAnswers(form, {}).answers, [
    ['Your experience with data privacy rules', 'Deletion jobs.'],
    ['Why Acme?', 'Two reasons:\n#1 the product\n#2 the team'],
  ]);
});
