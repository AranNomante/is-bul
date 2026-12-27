import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { extractPdfText, fillContact, findBrowser, findPandoc, findPdftotext, keywordFit, leftovers, linkContact, markdownToPdf, parseCheck, pdfName, pdfPages, sourceCvPath } from '../src/pdf.ts';

test('fillContact fills the placeholders it has values for and takes out the rest with their separators', () => {
  const md = 'City, Turkey · [email] · [phone] · [LinkedIn] · [GitHub] · [website]\n\nMail me at [email].';
  const { text, missing } = fillContact(md, { email: 'a@b.c', github: 'github.com/x' });
  assert.equal(text, 'City, Turkey · a@b.c · github.com/x\n\nMail me at a@b.c.');
  assert.deepEqual(missing, ['[phone]', '[LinkedIn]', '[website]']);
});

test('fillContact takes out a leading placeholder with the separator after it', () => {
  const { text, missing } = fillContact('[email] · [GitHub]\nNext line', { github: 'github.com/x' });
  assert.equal(text, 'github.com/x\nNext line');
  assert.deepEqual(missing, ['[email]']);
});

test('fillContact takes out a field given as an empty string without listing it', () => {
  const { text, missing } = fillContact('[email] · [website]', { email: 'a@b.c', website: '' });
  assert.equal(text, 'a@b.c');
  assert.deepEqual(missing, []);
});

test('fillContact without contact details lists only placeholders present', () => {
  const { text, missing } = fillContact('No separators, just [GitHub].');
  assert.equal(text, 'No separators, just .');
  assert.deepEqual(missing, ['[GitHub]']);
});

test('linkContact links the email and the pages, keeps the text and encodes letters outside ASCII', () => {
  assert.deepEqual(linkContact({ name: 'Ada', email: 'a@b.c', phone: '1', linkedin: 'linkedin.com/in/ağa', github: 'https://github.com/x', website: '' }), {
    name: 'Ada', email: '[a@b.c](mailto:a@b.c)', phone: '1', linkedin: '[linkedin.com/in/ağa](<https://linkedin.com/in/a%C4%9Fa>)',
    github: '[https://github.com/x](<https://github.com/x>)', website: '',
  });
});

test('linkContact leaves text that is no web address as it is', () => {
  const contact = { linkedin: 'coming soon', github: '@ada', website: 'https://' };
  assert.deepEqual(linkContact(contact), contact);
});

test('leftovers finds brackets and TODOs but not Markdown links or ordinary words', () => {
  const md = 'See [my repo](https://x.y). Led [...] work. TODO: metric. [Company Name] rocks. XX users. Tuned insert batches; todo app.';
  assert.deepEqual(leftovers(md), ['[...]', 'TODO', '[Company Name]', 'XX']);
});

test('pdfPages reads the count of the root page tree, or null without one', () => {
  const pdf = (objects: string) => Buffer.from(`%PDF-1.4\n${objects}\n%%EOF`, 'latin1');
  assert.equal(pdfPages(pdf('2 0 obj\n<< /Type /Pages\n/Count 3\n/Kids [3 0 R 4 0 R 5 0 R] >>\nendobj')), 3);
  const nested = '1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 5 >> endobj 2 0 obj << /Type /Pages /Parent 1 0 R /Count 2 >> endobj 4 0 obj << /Type /Page /Parent 2 0 R >> endobj';
  assert.equal(pdfPages(pdf(nested)), 5);
  assert.equal(pdfPages(pdf('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj 2 0 obj << /Type /ObjStm /N 4 >> endobj')), null);
});

test('pdfName uses an ASCII form of the name, or the plain kind without one', () => {
  assert.equal(pdfName('Çağrı Işık Öztürk', 'cv'), 'Cagri-Isik-Ozturk-CV.pdf');
  assert.equal(pdfName('Ada Lovelace', 'cover-letter'), 'Ada-Lovelace-Cover-Letter.pdf');
  assert.equal(pdfName(undefined, 'cv'), 'cv.pdf');
});

const CV = `# Ada Lovelace

London, UK · ada@x.org · +44 20 7946 0958 · github.com/ada

## Summary

Builds Node.js services with PostgreSQL.

## Experience

### Backend Engineer

Acme · Remote · Mar 2021 – Present

### Developer

Beta · London · Jun 2018 – Feb 2021

## Education

BSc, 2018
`;
const PDF_TEXT = `Ada Lovelace
London, UK · ada@x.org · +44 20 7946 0958 · github.com/ada

Summary
Builds Node.js services with PostgreSQL.

Experience
Backend Engineer
Acme · Remote · Mar 2021 – Present
Developer
Beta · London · Jun 2018 –
Feb 2021

Education
BSc, 2018
`;
const WHO = { contact: { email: 'ada@x.org', phone: '+44 20 7946 0958', github: 'github.com/ada' } };

test('parseCheck is silent when the text holds everything in order, whatever the line wraps and case', () => {
  assert.deepEqual(parseCheck(CV, PDF_TEXT, WHO), []);
  assert.deepEqual(parseCheck(CV, PDF_TEXT.toUpperCase().replace(/ +/g, '  '), WHO), []);
});

test('parseCheck names the headings, dates and contact details missing from the text', () => {
  const text = PDF_TEXT.replace('Education\n', '').replace('Mar 2021', '').replace('ada@x.org', 'ada at x.org');
  const problems = parseCheck(CV, text, WHO);
  assert.deepEqual(problems, [
    'name and headings missing from the PDF text: "Education"',
    'dates missing from the PDF text: "Mar 2021"',
    'contact details missing from the PDF text: email',
  ]);
});

test('parseCheck reports headings and dates that come out in a different order', () => {
  const swapped = 'Ada Lovelace\nExperience\nBackend Engineer\nSummary\nBuilds services.\nDeveloper\nEducation\nJun 2018 Feb 2021 Mar 2021 BSc, 2018';
  assert.deepEqual(parseCheck(CV, swapped), [
    'name and headings out of reading order in the PDF text: "Experience", "Backend Engineer"',
    'dates out of reading order in the PDF text: "Jun 2018", "Feb 2021"',
  ]);
});

test('parseCheck splits the posting keywords into lost in the PDF and never on the CV', () => {
  const posting = 'We use PostgreSQL, Kafka and node.js daily.';
  const keywords = ['PostgreSQL', 'Kafka', 'Node.js', 'Rust'];
  const text = PDF_TEXT.replace('PostgreSQL', 'Postgre SQL');
  assert.deepEqual(parseCheck(CV, text, { posting, keywords }), [
    'posting terms on the CV but missing from the PDF text: "PostgreSQL"',
    'posting terms not on the CV (a gap, or add them if they are true): "Kafka"',
  ]);
});

test('parseCheck ignores contact fields the CV does not hold and reads Turkish months and headings', () => {
  const tr = '# Çağrı Işık\n\n## Deneyim\n\nAcme · Ağu 2020 – Günümüz\n';
  assert.deepEqual(parseCheck(tr, 'ÇAĞRI IŞIK\nDENEYIM\nAcme · Ağu 2020 – Günümüz', { contact: { email: 'a@b.c' } }), []);
  assert.deepEqual(parseCheck(tr, 'Çağrı Işık\nDeneyim\nAcme · 2020', {}), ['dates missing from the PDF text: "Ağu 2020"']);
});

test('sourceCvPath takes the PDF path from the Source CV line, without the note after it', () => {
  assert.equal(sourceCvPath('# Ada\n\nSource CV: C:\\Docs\\My CV\\ada-cv.pdf (English, 2 pages), read 2026-12-07.\n'), 'C:\\Docs\\My CV\\ada-cv.pdf');
  assert.equal(sourceCvPath('Source CV: `profile/ada.PDF`\n'), 'profile/ada.PDF');
  assert.equal(sourceCvPath('No such line'), null);
});

test('keywordFit splits the posting terms of the keyword list into those the CV has and lacks, across spellings', () => {
  const posting = 'Full stack role: Node, Postgres, Kafka and k8s. Rust is a plus.';
  const cv = '# Ada\nFull-Stack engineer. Node.js, PostgreSQL, Kubernetes.';
  assert.deepEqual(keywordFit(posting, cv, ['fullstack', 'node', 'postgres', 'kubernetes', 'kafka', 'python']), {
    found: ['fullstack', 'node', 'postgres', 'kubernetes'],
    missing: ['kafka'],
  });
  assert.deepEqual(keywordFit('Build an AI agent.', 'Built AI agents.', ['ai agent']), { found: ['ai agent'], missing: [] });
  for (const s of ['We go live weekly. Go to market fast.', 'Go-to-market lead', 'Ready to go?']) assert.deepEqual(keywordFit(s, '', ['golang', 'go']), { found: [], missing: [] }, s);
  for (const s of ['Go, Rust', 'Services in Go and Python', 'a Go developer', 'node, go, python', 'Golang']) assert.deepEqual(keywordFit(s, 'Go', ['golang']), { found: ['golang'], missing: [] }, s);
});

const pandoc = findPandoc();
test('markdownToPdf never leaves an old PDF behind to pass for the new one', { skip: !pandoc && 'no pandoc' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-pdf-'));
  try {
    writeFileSync(join(dir, 'cv.md'), '# Ada Lovelace');
    writeFileSync(join(dir, 'Ada-Lovelace-CV.pdf'), 'old');
    // Node stands in for a browser that fails: it knows none of the options.
    assert.throws(() => markdownToPdf(dir, 'cv', { name: 'Ada Lovelace' }, dir, { pandoc: pandoc as string, browser: process.execPath }));
    // Nor its working files, which hold the contact details and which a run at the same time must not share.
    assert.deepEqual(readdirSync(dir), ['cv.md']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const tools = [pandoc, findBrowser(), findPdftotext()];
test('markdownToPdf makes the contact details and the links in the text clickable', { skip: !tools.every(Boolean) && 'no pandoc, browser or pdftotext' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-pdf-'));
  try {
    writeFileSync(join(dir, 'cv.md'), '# Ada Lovelace\n\n[email] · [LinkedIn]\n\n### Acme ([acme.test](https://acme.test/x))');
    const { pdf, filled } = markdownToPdf(dir, 'cv', { email: 'ada@x.org', linkedin: 'linkedin.com/in/ağa' }, dir, { pandoc: tools[0] as string, browser: tools[1] as string });
    const bytes = readFileSync(pdf, 'latin1');
    for (const url of ['mailto:ada@x.org', 'https://linkedin.com/in/a%C4%9Fa', 'https://acme.test/x']) assert.ok(bytes.includes(`/URI (${url})`), url);
    assert.match(filled, /ada@x\.org · linkedin\.com\/in\/ağa/);
    assert.match(extractPdfText(pdf, tools[2] as string), /ada@x\.org · linkedin\.com\/in\/ağa/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('markdownToPdf runs no script a posting may have put in the text, and keeps the page as it is', { skip: !tools.every(Boolean) && 'no pandoc, browser or pdftotext' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-pdf-'));
  try {
    const ran = "document.querySelector('h1').textContent='RAN'";
    writeFileSync(join(dir, 'cv.md'), `---
header-includes: |
  <script>onload=()=>{${ran}}</script>
---

# Ada Lovelace

Line one<br>line two <script>${ran}</script><img src=x onerror="${ran}"> \`<script>${ran}</script>\`{=html}

![](x.png){onerror="${ran}"}
`);
    const { pdf } = markdownToPdf(dir, 'cv', {}, dir, { pandoc: tools[0] as string, browser: tools[1] as string });
    assert.match(extractPdfText(pdf, tools[2] as string), /^Ada Lovelace\s+Line one\r?\n\s*line two/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('markdownToPdf keeps a list and a heading apart from the line above without an empty line between', { skip: !tools.every(Boolean) && 'needs pandoc, a browser and pdftotext' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-pdf-'));
  try {
    writeFileSync(join(dir, 'cv.md'), '# Ada Lovelace\n\nBackend work\n### Engineer, Acme\n\n2021 – 2025\n- Built APIs\n### Intern, Globex\n');
    const { pdf } = markdownToPdf(dir, 'cv', {}, dir, { pandoc: tools[0] as string, browser: tools[1] as string });
    const lines = extractPdfText(pdf, tools[2] as string).split('\n').map((l) => l.trimEnd());
    for (const line of ['Backend work', 'Engineer, Acme', '2021 – 2025', 'Intern, Globex']) assert.ok(lines.includes(line), lines.join(' / '));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
