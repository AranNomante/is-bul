import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDb } from '../src/db.ts';
import { appliedPostings, baseDomain, emailTo, matchHints, namesCompany } from '../src/inbox.ts';

const EMAIL_MD = `To: Acme İK <ik@acme.com.tr>
Subject: Yazılım Geliştirici başvurusu (kariyer.net ilanı) – [name]
Attach: Name-CV.pdf

Sayın Yetkili,
Bu satırda başka bir adres geçiyor: info@other.com
`;

test('emailTo reads the addresses on the To line only, lowercased', () => {
  assert.deepEqual(emailTo(EMAIL_MD), ['ik@acme.com.tr']);
  assert.deepEqual(emailTo('To: Jobs@Acme.com, hr@acme.com\nSubject: x'), ['jobs@acme.com', 'hr@acme.com']);
  assert.deepEqual(emailTo(''), []);
  assert.deepEqual(emailTo('To: \nSubject: x'), []);
});

test('baseDomain keeps the registrable part, two-level country domains included', () => {
  assert.equal(baseDomain('careers.acme.com'), 'acme.com');
  assert.equal(baseDomain('www.Acme.com.tr'), 'acme.com.tr');
  assert.equal(baseDomain('acme.io'), 'acme.io');
  assert.equal(baseDomain('jobs.acme.co.uk'), 'acme.co.uk');
  assert.equal(baseDomain('shop.acme.de'), 'acme.de');
});

test('namesCompany matches a domain whose name and the company name start the same way', () => {
  assert.equal(namesCompany('quillstack.com', 'Quill Stack'), true);
  assert.equal(namesCompany('veridiantech.com', 'Veridian Technologies'), true);
  assert.equal(namesCompany('orchardia.org', 'Orchardia (YC S18, non-profit)'), true);
  assert.equal(namesCompany('telvira.com', 'TELVİRA MÜŞTERİ HİZMETLERİ ANONİM ŞİRKETİ'), true);
  assert.equal(namesCompany('zentohq.com', 'Zento'), true);
  assert.equal(namesCompany('github.com', 'Corvio YC25'), false);
  assert.equal(namesCompany('ashbyhq.com', 'Corvio YC25'), false);
  // Too short to tell.
  assert.equal(namesCompany('abc.com', 'ABC Corp'), false);
});

test('matchHints takes the board token from ATS and Himalayas URLs and nothing from other hosts', () => {
  const base = { company: 'Acme', description: '' };
  assert.deepEqual(matchHints({ ...base, source: 'greenhouse', url: 'https://job-boards.greenhouse.io/acme/jobs/123' }), { host: 'job-boards.greenhouse.io', token: 'acme', domains: [], emailTo: [] });
  assert.equal(matchHints({ ...base, source: 'lever', url: 'https://jobs.eu.lever.co/acme/0f0e' }).token, 'acme');
  assert.equal(matchHints({ ...base, source: 'ashby', url: 'https://jobs.ashbyhq.com/acme/abc' }).token, 'acme');
  assert.equal(matchHints({ ...base, source: 'himalayas', url: 'https://himalayas.app/companies/acme-labs/jobs/x?utm_source=api' }).token, 'acme-labs');
  assert.equal(matchHints({ ...base, source: 'hn', url: 'https://news.ycombinator.com/item?id=1' }).token, null);
  assert.equal(matchHints({ ...base, source: 'kariyer', url: 'https://www.kariyer.net/is-ilani/acme-yazilim-1' }).token, null);
  assert.deepEqual(matchHints({ ...base, source: 'hn', url: 'not a url' }), { host: '', token: null, domains: [], emailTo: [] });
});

test('matchHints finds the company domain in its own career URL, links and addresses in the posting, and email.md', () => {
  const own = matchHints({ source: 'websearch', company: 'Acme', url: 'https://careers.acme.com/jobs/senior-backend-engineer', description: '' });
  assert.deepEqual(own.domains, ['acme.com']);
  const hn = matchHints({
    source: 'hn',
    company: 'Acme Labs (YC W24)',
    url: 'https://news.ycombinator.com/item?id=1',
    description: 'Acme | Backend | Remote. https://github.com/acme-labs/x https://jobs.ashbyhq.com/acme/123 https://www.acmelabs.io/careers Apply: jobs@acmelabs.io or founder@gmail.com https://forms.gle/x',
  });
  assert.deepEqual(hn.domains, ['acmelabs.io']);
  assert.equal(hn.token, null);
  const kariyer = matchHints({ source: 'kariyer', company: 'XYZ YAZILIM SAN. VE TİC. A.Ş.', url: 'https://www.kariyer.net/is-ilani/xyz-1', description: '' }, EMAIL_MD);
  // The application address's domain counts even when its name differs from the legal name.
  assert.deepEqual(kariyer, { host: 'www.kariyer.net', token: null, domains: ['acme.com.tr'], emailTo: ['ik@acme.com.tr'] });
  const free = matchHints({ source: 'kariyer', company: 'Acme', url: 'https://www.kariyer.net/is-ilani/acme-1', description: '' }, 'To: acme.hr@gmail.com\n');
  assert.deepEqual(free.domains, []);
  assert.deepEqual(free.emailTo, ['acme.hr@gmail.com']);
});

test('appliedPostings lists applied and interview postings with dates, hints and events, and changes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isbul-'));
  try {
    const db = openDb(join(dir, 'test.db'));
    const add = db.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance,
      status, first_seen, last_seen, applied_at) VALUES (?, ?, 'Acme', 'Backend Engineer', 'Remote', ?, '', ?, 'core', 0, ?, '2026-11-01T08:00:00.000Z', 't', ?)`);
    add.run('kariyer:1', 'kariyer', 'https://www.kariyer.net/is-ilani/acme-1', 'k1', 'applied', null);
    add.run('greenhouse:acme:2', 'greenhouse', 'https://job-boards.greenhouse.io/acme/jobs/2', 'k2', 'interview', '2026-12-01T10:00:00.000Z');
    add.run('hn:3', 'hn', 'https://news.ycombinator.com/item?id=3', 'k3', 'rejected', '2026-11-20T10:00:00.000Z');
    add.run('hn:4', 'hn', 'https://news.ycombinator.com/item?id=4', 'k4', 'evaluated', null);
    db.prepare(`INSERT INTO evaluations (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at)
      VALUES ('kariyer:1', 'core', 70, 'onsite_tr', '', '[]', 'apply', '', '2026-11-10T09:00:00.000Z')`).run();
    db.prepare(`INSERT INTO events (job_id, kind, date, notes, created_at) VALUES ('greenhouse:acme:2', 'interview', '2026-12-05', 'call', 't')`).run();
    mkdirSync(join(dir, 'out', 'kariyer_1'), { recursive: true });
    writeFileSync(join(dir, 'out', 'kariyer_1', 'email.md'), 'To: ik@acme.com\nSubject: x\n');
    const before = db.prepare('SELECT * FROM jobs ORDER BY id').all().map((r) => ({ ...r }));

    const rows = appliedPostings(db, (id) => join(dir, 'out', id.replaceAll(':', '_')));
    assert.deepEqual(
      rows.map((r) => ({ ...r, events: r.events.map((e) => ({ ...e })) })),
      [
        {
          id: 'kariyer:1', source: 'kariyer', company: 'Acme', title: 'Backend Engineer', status: 'applied', applied: '2026-11-10', estimated: true,
          after: '2026/11/09', host: 'www.kariyer.net', token: null, domains: ['acme.com'], emailTo: ['ik@acme.com'], events: [],
        },
        {
          id: 'greenhouse:acme:2', source: 'greenhouse', company: 'Acme', title: 'Backend Engineer', status: 'interview', applied: '2026-12-01', estimated: false,
          after: '2026/11/30', host: 'job-boards.greenhouse.io', token: 'acme', domains: [], emailTo: [], events: [{ kind: 'interview', date: '2026-12-05' }],
        },
      ],
    );
    assert.deepEqual(db.prepare('SELECT * FROM jobs ORDER BY id').all().map((r) => ({ ...r })), before);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n, 1);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('appliedPostings takes the host of the posting on its employer\'s site when it is known', () => {
  const db = openDb(':memory:');
  db.exec(`INSERT INTO jobs (id, source, company, title, location, url, apply_url, description, dedupe_key, lane_hint, relevance, status, first_seen, last_seen, applied_at)
    VALUES ('freehire:x', 'freehire', 'Acme', 'Engineer', '', 'https://freehire.me/jobs/x', 'https://careers.acme.io/jobs/1', '', 'k', 'core', 0, 'applied', '', '', '2026-12-01T12:00:00.000Z')`);
  const [row] = appliedPostings(db, () => 'none');
  assert.equal(row?.host, 'careers.acme.io');
  assert.deepEqual(row?.domains, ['acme.io']);
  db.close();
});
