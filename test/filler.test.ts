import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { fillerContact, writeFiller } from '../src/filler.ts';
// @ts-expect-error plain JavaScript, for the browser
import { postingFor } from '../src/filler/match.js';
import { findBrowser } from '../src/pdf.ts';

const SRC = join(import.meta.dirname, '..', 'src', 'filler');
const dir = mkdtempSync(join(tmpdir(), 'isbul-filler-'));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

const contact = { name: 'Ada Lovelace', email: 'ada@acme.test', phone: '+90 555 000 00 00', linkedin: 'linkedin.com/in/ada', github: 'https://github.com/ada' };
const browser = findBrowser();

/** The page after `script` ran in it, as headless Chrome or Edge leaves it. */
function run(name: string, script: string): string {
  const page = join(dir, `${name}.html`);
  writeFileSync(join(dir, 'submitted.html'), '<p>SUBMITTED</p>');
  writeFileSync(page, `${readFileSync(join(import.meta.dirname, 'filler-form.html'), 'utf8')}<script src="${pathToFileURL(join(SRC, 'fill.js'))}"></script><script>${script}</script>`);
  const args = ['--headless', '--disable-gpu', `--user-data-dir=${join(dir, `${name}-profile`)}`, '--virtual-time-budget=60000', '--dump-dom', pathToFileURL(page).href];
  return execFileSync(browser as string, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

test('the filler fills a form and never submits it', { skip: !browser && 'no Chrome or Edge' }, () => {
  const input = {
    contact: fillerContact(contact, 'Izmir'),
    answers: [
      ['Why do you want to work at Acme?', 'I build data tools.\n\nAcme does too.'],
      ['Expected yearly salary in USD', '70,000 USD a year as a contractor.'],
      ['Aylık net ücret beklentiniz (TL)', '120.000 TL'],
      ['KVKK aydınlatma metnini okudum, onaylıyorum', 'Evet'],
      // Only the owner gives these, even when form.md has an answer.
      ...['Doğum tarihiniz', 'T.C. kimlik numaranız', 'Cinsiyetiniz', 'Kişisel verilerinizin işlenmesine izin veriyor musunuz?', 'Geburtsdatum', 'Geschlecht', 'Ich stimme der Datenschutzerklärung zu', 'Einwilligung', 'Privacy acknowledgement'].map((q) => [q, 'Yes']),
      ['Which level fits you best?', 'Senior'],
      ['Are you authorized to work in Turkey?', 'Yes'],
      ['Do you need visa sponsorship?', 'No, I work remotely from Turkey.'],
      ['Which of these have you used?', 'SQL, Go'],
      ['What is your notice period?', 'Two weeks'],
      ['Describe yourself in ten characters', 'More than ten characters'],
      ['How did you hear about us?', 'A job board'],
      ['I agree to the privacy policy', 'Yes'],
    ],
    files: { cv: { name: 'Ada-Lovelace-CV.pdf', data: btoa('%PDF-1.4 cv') } },
  };
  const dom = run('fill', `isbulFill(${JSON.stringify(input)}).then(report)`);
  const out = JSON.parse(dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)?.[1]?.replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&') ?? 'null');
  assert.ok(out, `no result: ${dom.slice(0, 500)}`);
  assert.doesNotMatch(dom, /<p>SUBMITTED<\/p>/);
  assert.deepEqual(out.events, [], 'no key press and no click on anything but an option');
  assert.deepEqual(out.values, {
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@acme.test',
    phone: '+90 555 000 00 00',
    linkedin: 'https://linkedin.com/in/ada',
    referrer: '',
    why: 'I build data tools.\n\nAcme does too.',
    salary: '70000',
    monthly: '120000',
    level: 'senior',
    short: '',
    kept: 'typed by the owner',
    password: '',
    birth: '',
    trap: '',
    location: 'Izmir, Türkiye',
    authorized: 'yes',
    kvkk: '',
    private: '',
    tools: 'sql,go',
    sponsorship: 'No',
    consent: 'false',
    autofill: '',
    resume: 'Ada-Lovelace-CV.pdf',
  });
  assert.deepEqual(out.left, ['Describe yourself in ten characters *', 'I agree to the privacy policy *', 'KVKK aydınlatma metnini okudum, onaylıyorum *', 'Your birth date *'].sort());
});

test('the filler reaches fields in shadow roots and picks the resume upload', { skip: !browser && 'no Chrome or Edge' }, () => {
  const input = { contact: fillerContact(contact, 'Izmir'), answers: [], files: { cv: { name: 'Ada-Lovelace-CV.pdf', data: btoa('%PDF-1.4 cv') } } };
  const dom = run(
    'shadow',
    `document.body.innerHTML = '<div id="host"></div>';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<div><p>Autocomplete your application</p><div><input type="file" id="a"></div></div><div><p>Resume *</p><div><input type="file" id="b"></div></div><label for="c">First name*</label><input id="c">';
    isbulFill(${JSON.stringify(input)}).then(() => (document.body.innerHTML = '<pre id="out">' + [...root.querySelectorAll('input')].map((el) => el.files?.[0]?.name ?? (el.type === 'file' ? '' : el.value)).join('|') + '</pre>'))`,
  );
  assert.equal(dom.match(/<pre id="out">([^<]*)<\/pre>/)?.[1], '|Ada-Lovelace-CV.pdf|Ada');
});

test('the filler leaves a CV box it skips to the owner, and goes on when the form redraws its questions', { skip: !browser && 'no Chrome or Edge' }, () => {
  const input = { contact: fillerContact(contact, 'Izmir'), answers: [['Which country do you live in?', 'Turkey'], ['Are you open to remote work?', 'Yes'], ['Do you have a laptop?', 'Yes']], files: { cv: { name: 'Ada-Lovelace-CV.pdf', data: btoa('%PDF-1.4 cv') } } };
  /** What it reports as left, then `after`: an expression read from the page, or from the report `r`, once it is done. */
  const left = (name: string, html: string, before = '', after = `''`) => {
    const dom = run(name, `document.body.innerHTML = ${JSON.stringify(html)}; ${before}
      isbulFill(${JSON.stringify(input)}).then((r) => (r.left.join('|') || 'none') + ${after}, (e) => 'failed: ' + e.message).then((s) => (document.body.innerHTML = '<pre id="out">' + s + '</pre>'))`);
    return dom.match(/<pre id="out">([^<]*)<\/pre>/)?.[1];
  };
  assert.equal(left('only', '<div><p>Upload your resume to autofill your application</p><div><input type="file"></div></div>'), 'CV');
  assert.equal(left('one-block', '<div><p>Autocomplete your application</p><input type="file"><p>Resume *</p><input type="file"></div>'), 'CV');
  assert.equal(left('both', '<div><p>Autocomplete your application</p><div><input type="file"></div></div><div><p>Resume *</p><div><input type="file"></div></div>'), 'none');
  const question = '<div id="w"><label for="e">Email *</label><input id="e" type="email"><div role="radiogroup" aria-labelledby="q"><span id="q">Are you open to remote work?</span><label><input type="radio" name="a" value="yes">Yes</label><label><input type="radio" name="a" value="no">No</label></div></div>';
  assert.equal(left('redrawn', `<label for="r">Resume</label><input type="file" id="r">${question}`, "r.addEventListener('change', () => (w.innerHTML = w.innerHTML));", "' ' + w.querySelector('[type=email]').value + ' ' + w.querySelector(':checked')?.value"), 'none ada@acme.test yes');
  // An answer that redraws the next question: that one is left to the owner, not reported as filled.
  const next = '<div id="n"><fieldset><legend>Do you have a laptop? *</legend><label><input type="radio" name="b" value="yes">Yes</label><label><input type="radio" name="b" value="no">No</label></fieldset></div>';
  assert.equal(left('chained', `${question}${next}`, "w.addEventListener('change', () => (n.innerHTML = n.innerHTML));"), 'Do you have a laptop? *');
  // The same for a field an answer redraws or adds, for pressed-state buttons, and for an answer the page loses again.
  const country = '<label for="c">Which country do you live in? *</label><select id="c"><option value="">Select</option><option value="t">Turkey</option></select>';
  const email = '<label for="m">Email *</label><input id="m" type="email">';
  const filled = "' / ' + r.filled.join('|')";
  assert.equal(left('select', `${country}<div id="n">${email}</div>`, "c.addEventListener('change', () => (n.innerHTML = n.innerHTML));", filled), 'Email * / Which country do you live in? *');
  assert.equal(left('added', `${country}<div id="n"></div>`, `c.addEventListener('change', () => (n.innerHTML = ${JSON.stringify(email)}));`, filled), 'Email * / Which country do you live in? *');
  assert.equal(left('lost', `${email.replace(' *', '')}<p></p>${country}`, "c.addEventListener('change', () => (m.value = ''));", filled), 'Email / Which country do you live in? *');
  const pressed = (id: string, q: string) => `<div id="${id}"><fieldset><legend>${q} *</legend><div><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div></fieldset></div>`;
  assert.equal(
    left('pressed', pressed('p', 'Are you open to remote work?') + pressed('n', 'Do you have a laptop?'), "p.addEventListener('click', (e) => { e.target.setAttribute('aria-pressed', 'true'); n.innerHTML = n.innerHTML; });", filled),
    'Do you have a laptop? * / Are you open to remote work? *',
  );
  // A CV the form drops again, and what only the owner may give.
  const cv = '<div id="n"><label for="r">Resume</label><input type="file" id="r"></div>';
  assert.equal(left('dropped', country + cv, "c.addEventListener('change', () => (n.innerHTML = n.innerHTML));", filled), 'CV / Which country do you live in? *');
  assert.equal(left('shown-name', country + cv, "c.addEventListener('change', () => (n.innerHTML = 'Ada-Lovelace-CV.pdf'));"), 'none');
  assert.equal(left('owner', '<p><label for="s">Email *</label><input id="s" type="password"></p><p><label><input type="checkbox" required> I agree</label></p><p><label><input type="checkbox" name="news"> Send me news</label></p>', '', "' / ' + s.value"), 'Email *|I agree / ', 'a password field stays empty whatever its label says');
  // Two fields with one label, and an optional question that is redrawn: each by its own field.
  assert.equal(left('same', '<p><label for="x">Email</label><input id="x"></p><p><label for="y">Email</label><select id="y"><option>Work</option><option>Home</option></select></p>', '', filled), 'none / Email');
  assert.equal(left('optional', country + question.replace('id="w"', 'id="n"').replace(/<label for="e">.*?type="email">/, ''), "c.addEventListener('change', () => setTimeout(() => (n.innerHTML = n.innerHTML), 100));", filled), 'none / Which country do you live in? *');
  // A select whose first option is the answer, and a list that shows its choice elsewhere, are answered.
  const first = '<label for="c">Which country do you live in? *</label><select id="c"><option>Turkey</option><option>Spain</option></select>';
  const list = '<div><label for="l">Do you have a laptop? *</label><input id="l" role="combobox"></div><div role="option" id="o">Yes</div>';
  assert.equal(left('shown', first + list, "o.addEventListener('click', () => setTimeout(() => (l.value = ''), 200));"), 'none');
});

test('the dummy page does submit when its button is clicked', { skip: !browser && 'no Chrome or Edge' }, () => {
  assert.match(run('native', `document.querySelector('[type=submit]').click()`), /<p>SUBMITTED<\/p>/);
  assert.match(run('scripted', `document.querySelector('#lever').click()`), /<p>SUBMITTED<\/p>/);
});

test('the filler has no code that could submit or press a key', () => {
  const code = ['fill.js', 'background.js'].map((f) => readFileSync(join(SRC, f), 'utf8')).join('\n');
  assert.doesNotMatch(code, /requestSubmit|\.submit\(|KeyboardEvent|keydown|keypress|keyup|execCommand|debugger|type=submit/);
  // The three clicks: a radio button or checkbox of a group, a pressed-state button, and a list option (through `mouse`).
  assert.deepEqual(code.match(/\S+\.click\(\)/g), ['els[i].click()', 'buttons[at].click()']);
  assert.deepEqual(code.match(/mouse\(.*'click'\)/g), [`mouse(found[at], 'mousedown', 'mouseup', 'click')`]);
  assert.deepEqual(JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8')).permissions, ['activeTab', 'scripting']);
});

test('postingFor finds a posting by its own page or its form, and nothing else', () => {
  const postings = [
    { id: 'a', urls: ['https://jobs.ashbyhq.com/acme/123/application'] },
    { id: 'b', urls: ['https://boards.greenhouse.io/acme/jobs/45', 'https://acme.test/careers?gh_jid=45'] },
    { id: 'c', urls: ['https://acme.test'] },
  ];
  const id = (url: string) => postingFor(url, postings)?.id;
  assert.equal(id('https://jobs.ashbyhq.com/acme/123'), 'a');
  assert.equal(id('https://jobs.ashbyhq.com/acme/123/application?utm_source=x'), 'a');
  assert.equal(id('https://jobs.ashbyhq.com/acme/1234'), undefined);
  assert.equal(id('https://job-boards.greenhouse.io/acme/jobs/45#app'), 'b');
  assert.equal(id('https://www.acme.test/careers/?gh_jid=45&x=1'), 'b');
  assert.equal(id('https://acme.test/careers?gh_jid=46'), undefined);
  assert.equal(id('https://job-boards.greenhouse.io/embed/job_app?for=acme&token=45'), 'b');
  assert.equal(id('https://acme.test/login'), undefined);
  const dover = [{ id: 'd', urls: ['https://app.dover.com/apply/acme/123'] }];
  assert.equal(postingFor('https://jobs.dover.com/acme/123?src=app', dover)?.id, 'd');
});

test('postingFor takes the closest link, not the first', () => {
  const list = { id: 'list', urls: ['https://acme.test/careers'] };
  const byPath = { id: 'path', urls: ['https://acme.test/careers/backend'] };
  const byQuery = { id: 'query', urls: ['https://acme.test/careers?id=2'] };
  for (const postings of [[list, byPath, byQuery], [byQuery, byPath, list]]) {
    assert.equal(postingFor('https://acme.test/careers/backend', postings)?.id, 'path');
    assert.equal(postingFor('https://acme.test/careers?id=2', postings)?.id, 'query');
    assert.equal(postingFor('https://acme.test/careers', postings)?.id, 'list');
  }
});

test('postingFor tells jobs apart that only the query names', () => {
  const one = { id: '1', urls: ['https://acme.test/job?id=1&utm_source=x'] };
  const two = { id: '2', urls: ['https://acme.test/job?id=2'] };
  const id = (url: string, postings = [one, two]) => postingFor(url, postings)?.id;
  assert.equal(id('https://acme.test/job?id=1&utm_source=y'), '1');
  assert.equal(id('https://acme.test/job?lang=en&id=2'), '2');
  assert.equal(id('https://acme.test/job?id=3'), undefined);
  assert.equal(id('https://acme.test/job/5?lang=tr', [{ id: '5', urls: ['https://acme.test/job/5?lang=en'] }]), '5', 'the same job in another language');
  assert.equal(id('https://acme.test/job?id=2', [one]), undefined);
  assert.equal(id('https://acme.test/job'), undefined, 'either of the two');
  assert.equal(id('https://acme.test/job', [one]), '1');
});

test('writeFiller packs the postings that have a CV, with form.md as answers', () => {
  const folder = join(dir, 'acme_1');
  mkdirSync(folder);
  mkdirSync(join(dir, 'acme_2'));
  writeFileSync(join(folder, 'Ada-Lovelace-CV.pdf'), 'pdf');
  writeFileSync(
    join(folder, 'form.md'),
    'Cover letter: not asked.\nForm: https://jobs.lever.co/acme/1/apply\n\n### LinkedIn (required)\n\nfrom config.json contact\n\n### Why us? (required, assumed)\n\nBecause.\n\nReally.\n\n### Open question (optional)\n\n\n\n### Privacy consent (required)\n\nYes\n\n## Check before sending\n\n- One line.\n',
  );
  const job = (n: number) => ({ id: `acme:${n}`, company: 'Acme', title: 'Engineer', url: `https://acme.test/jobs/${n}`, status: 'evaluated' });
  const target = join(dir, 'filler');
  const postings = writeFiller(target, [{ job: job(1), folder }, { job: job(2), folder: join(dir, 'acme_2') }], contact, 'Izmir');
  assert.deepEqual(postings, [
    {
      id: 'acme:1',
      name: 'Acme - Engineer',
      urls: ['https://jobs.lever.co/acme/1/apply', 'https://acme.test/jobs/1'],
      answers: [['LinkedIn', 'https://linkedin.com/in/ada'], ['Why us?', 'Because.\n\nReally.']],
      files: { cv: { name: 'Ada-Lovelace-CV.pdf', path: 'files/acme_1/cv.pdf' }, letter: undefined },
    },
  ]);
  for (const f of ['manifest.json', 'background.js', 'match.js', 'fill.js', 'data.json', 'files/acme_1/cv.pdf']) assert.ok(existsSync(join(target, f)), f);
});

test('writeFiller leaves out a posting whose CV or cover letter changed after its PDF was made', () => {
  const folder = join(dir, 'acme_3');
  mkdirSync(folder);
  const write = (name: string, second: number) => {
    writeFileSync(join(folder, name), name);
    utimesSync(join(folder, name), second, second);
  };
  const job = { id: 'acme:3', company: 'Acme', title: 'Engineer', url: 'https://acme.test/jobs/3', status: 'evaluated' };
  const packed = () => writeFiller(join(dir, 'filler-stale'), [{ job, folder }], contact, 'Izmir').length;
  write('cv.md', 100);
  write('Ada-Lovelace-CV.pdf', 200);
  assert.equal(packed(), 1);
  write('cv.md', 300);
  assert.equal(packed(), 0);
  write('Ada-Lovelace-CV.pdf', 400);
  write('cover-letter.md', 300);
  assert.equal(packed(), 0, 'a letter without its PDF');
  write('Ada-Lovelace-Cover-Letter.pdf', 200);
  assert.equal(packed(), 0, 'an old letter');
  write('Ada-Lovelace-Cover-Letter.pdf', 400);
  assert.equal(packed(), 1);
  const letter = () => writeFiller(join(dir, 'filler-stale'), [{ job, folder }], contact, 'Izmir')[0]?.files.letter?.name;
  assert.equal(letter(), 'Ada-Lovelace-Cover-Letter.pdf');
  rmSync(join(folder, 'cover-letter.md'));
  assert.equal(letter(), undefined, 'the PDF of a deleted letter');
});

test('fillerContact encodes an address and keeps text that is none', () => {
  const { linkedin, website } = fillerContact({ linkedin: 'linkedin.com/in/ağa', website: 'coming soon' }, 'Izmir');
  assert.deepEqual([linkedin, website], ['https://linkedin.com/in/a%C4%9Fa', 'coming soon']);
});

test('writeFiller opens the form that was read when form.md names none', () => {
  const folder = join(dir, 'acme_6');
  mkdirSync(folder);
  writeFileSync(join(folder, 'Ada-Lovelace-CV.pdf'), 'pdf');
  const job = { id: 'acme:6', company: 'Acme', title: 'Engineer', url: 'https://board.test/acme/6', form_url: 'https://jobs.ashbyhq.com/acme/6/application', status: 'evaluated' };
  assert.deepEqual(writeFiller(join(dir, 'filler-form'), [{ job, folder }], contact, 'Izmir')[0]?.urls, [job.form_url, job.url]);
});

// Two sessions may write it at once: one must not delete what the other is copying.
test('writeFiller deletes only the PDFs of postings it no longer holds', () => {
  const folder = join(dir, 'acme_5');
  mkdirSync(folder);
  writeFileSync(join(folder, 'Ada-Lovelace-CV.pdf'), 'pdf');
  const target = join(dir, 'filler-kept');
  const job = { id: 'acme:5', company: 'Acme', title: 'Engineer', url: 'https://acme.test/jobs/5', status: 'saved' };
  writeFiller(target, [{ job, folder }], contact, 'Izmir');
  writeFileSync(join(target, 'files', 'acme_5', 'copying'), '');
  writeFiller(target, [{ job, folder }], contact, 'Izmir');
  assert.ok(existsSync(join(target, 'files', 'acme_5', 'copying')));
  writeFiller(target, [], contact, 'Izmir');
  assert.ok(!existsSync(join(target, 'files', 'acme_5')));
});
