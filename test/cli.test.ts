import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { openDb } from '../src/db.ts';
import { findBrowser, findPandoc, outdated } from '../src/pdf.ts';

// The commands run in a copy of the code, since cli.ts opens the database next to it.
const REPO = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'isbul-cli-'));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
cpSync(join(REPO, 'src'), join(dir, 'src'), { recursive: true });
copyFileSync(join(REPO, 'package.json'), join(dir, 'package.json'));
mkdirSync(join(dir, 'data', 'tmp'), { recursive: true });
const config = JSON.parse(readFileSync(join(REPO, 'config.example.json'), 'utf8'));
writeFileSync(join(dir, 'config.json'), JSON.stringify({ ...config, kariyerSearches: ['/is-ilanlari?kw=x'], contact: { name: 'Ada Lovelace' } }));

const db = openDb(join(dir, 'data', 'isbul.db'));
const insertInto = (d: typeof db, n: number) => d.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, first_seen, last_seen)
  VALUES (?, 'greenhouse', 'Acme', 'Engineer', 'Remote', ?, 'Build APIs.', ?, 'core', 0, '2026-12-01', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`).run(`greenhouse:acme:${n}`, `https://acme.test/${n}`, `acme:${n}`);
for (const n of [1, 2]) insertInto(db, n);
db.close();

function cli(args: string[], preload: string[] = []): { out: string; err: string; status: number | null } {
  const r = spawnSync(process.execPath, [...preload, 'src/cli.ts', ...args], { cwd: dir, encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}

test('fetch does not ask a source again within its interval after a 403', () => {
  const stub = join(dir, 'refuse.mjs');
  writeFileSync(stub, "globalThis.fetch = async (url) => { console.log('REQUEST', url); return new Response('', { status: 403 }); };");
  const run = () => cli(['fetch', '--only', 'kariyer'], ['--import', pathToFileURL(stub).href]).out;
  const first = run();
  assert.equal(first.match(/REQUEST/g)?.length, 1);
  assert.match(first, /kariyer: ERROR HTTP 403 .*not asked again for 12 h/);
  const second = run();
  assert.doesNotMatch(second, /REQUEST/);
  assert.match(second, /kariyer: skipped/);
});

test('fetch starts a source\'s interval before its first request, and takes it back when the source fails', () => {
  const stub = join(dir, 'fail.mjs');
  writeFileSync(stub, `import { DatabaseSync } from 'node:sqlite';
    globalThis.fetch = async () => {
      console.log('LOGGED', new DatabaseSync('data/isbul.db').prepare("SELECT last_run FROM fetch_log WHERE source_key = 'remotive'").get()?.last_run.slice(0, 4) > '2020');
      return new Response('', { status: 404 });
    };`);
  const run = () => cli(['fetch', '--only', 'remotive'], ['--import', pathToFileURL(stub).href]).out;
  for (const time of ['first', 'second']) {
    const out = run();
    assert.match(out, /LOGGED true/, time);
    assert.match(out, /remotive: ERROR HTTP 404/, time);
  }
});

test('alive waits 3 s between requests to kariyer.net, and not for other boards', () => {
  const d = openDb(join(dir, 'data', 'isbul.db'));
  const add = d.prepare(`INSERT INTO jobs (id, source, company, title, location, url, description, dedupe_key, lane_hint, relevance, first_seen, last_seen)
    VALUES (?, 'kariyer', 'Acme', 'Engineer', 'Remote', ?, '', ?, 'core', 0, '', '')`);
  for (const n of [1, 2]) add.run(`kariyer:${n}`, `https://www.kariyer.net/is-ilani/x-${n}`, `k:${n}`);
  const stub = join(dir, 'pause.mjs');
  writeFileSync(stub, `import timers from 'node:timers/promises';
    import { syncBuiltinESMExports } from 'node:module';
    timers.setTimeout = async (ms) => console.log('WAIT', ms);
    syncBuiltinESMExports();
    globalThis.fetch = async (url) => { console.log('ASK', new URL(url).host); return new Response('{}'); };`);
  const { out } = cli(['alive', 'kariyer:1', 'greenhouse:acme:1', 'kariyer:2', 'greenhouse:acme:2'], ['--import', pathToFileURL(stub).href]);
  d.exec("DELETE FROM jobs WHERE source = 'kariyer'");
  d.close();
  assert.deepEqual(out.match(/^(?:WAIT|ASK).*/gm), ['ASK www.kariyer.net', 'ASK boards-api.greenhouse.io', 'WAIT 3000', 'ASK www.kariyer.net', 'ASK boards-api.greenhouse.io']);
});

test('websearch-save deletes its file, and form takes only a whole link', () => {
  const file = join(dir, 'data', 'tmp', 'websearch.json');
  writeFileSync(file, '[]');
  assert.equal(cli(['websearch-save', 'data/tmp/websearch.json']).status, 0);
  assert.equal(existsSync(file), false);
  for (const url of ['jobs.acme.test/apply/1', 'javascript:alert(1)', 'https://']) {
    const { err, status } = cli(['form', 'greenhouse:acme:1', '--url', url]);
    assert.match(err, /--url needs the whole link/, url);
    assert.equal(status, 1);
  }
  assert.match(cli(['form', 'greenhouse:acme:1', '--url', 'https://jobs.acme.test/1']).out, /read the form in the browser: https:\/\/jobs\.acme\.test\/1/);
});

test('save-evals deletes a file in data/tmp after saving it, also with a rejected evaluation, and no other file', () => {
  const evaluation = (n: number, score: number) => ({
    id: `greenhouse:acme:${n}`, lane: 'core', score, remote: 'eligible', remoteEvidence: '', verdict: 'apply', summary: 's',
    requirements: [{ req: 'x', status: 'met', critical: false, note: '' }],
  });
  const text = JSON.stringify([evaluation(1, 70), evaluation(2, 700)]);
  writeFileSync(join(dir, 'data', 'tmp', 'evals-1.json'), text);
  writeFileSync(join(dir, 'mine.json'), text);
  for (const file of ['data/tmp/evals-1.json', 'mine.json']) {
    const { out, err, status } = cli(['save-evals', file]);
    assert.match(out, /1 evaluation\(s\) saved/);
    assert.match(err, /1 rejected:\n#1 greenhouse:acme:2: score must be/);
    assert.equal(status, 1);
  }
  assert.equal(existsSync(join(dir, 'data', 'tmp', 'evals-1.json')), false);
  assert.equal(existsSync(join(dir, 'mine.json')), true);
});

test('pdf --sheet names no file to upload when the PDF could not be made', { skip: !(findPandoc() && findBrowser()) && 'no pandoc or browser' }, () => {
  const folder = join(dir, 'out', 'greenhouse_acme_1');
  // A folder in the PDF's place cannot be deleted as a file, like a PDF that is open in another program.
  mkdirSync(join(folder, 'Ada-Lovelace-CV.pdf'), { recursive: true });
  writeFileSync(join(folder, 'cv.md'), '# Ada Lovelace');
  writeFileSync(join(folder, 'sheet.md'), 'Upload: Ada-Lovelace-CV.pdf');
  const { out, err, status } = cli(['pdf', 'greenhouse:acme:1', '--sheet']);
  assert.match(err, /greenhouse:acme:1: /);
  assert.equal(status, 1);
  assert.doesNotMatch(out, /Upload/);
  assert.equal(existsSync(join(folder, 'sheet.md')), false);
});

test('use-general --force makes the PDF of the CV it replaces out of date', () => {
  const general = join(dir, 'out', 'general');
  const folder = join(dir, 'out', 'greenhouse_acme_2');
  for (const d of [general, folder]) mkdirSync(d, { recursive: true });
  writeFileSync(join(general, 'cv.md'), '# General');
  utimesSync(join(general, 'cv.md'), 100, 100);
  for (const f of ['cv.md', 'cv.pdf']) {
    writeFileSync(join(folder, f), 'tailored');
    utimesSync(join(folder, f), 200, 200);
  }
  assert.equal(outdated(folder, 'cv.md', 'cv.pdf'), false);
  cli(['use-general', 'greenhouse:acme:2', '--force']);
  assert.equal(readFileSync(join(folder, 'cv.md'), 'utf8'), '# General');
  assert.equal(outdated(folder, 'cv.md', 'cv.pdf'), true);
});

test('stats counts why strong postings were skipped, by the reason before the colon', () => {
  const d = openDb(join(dir, 'data', 'isbul.db'));
  const add = d.prepare(`INSERT INTO evaluations (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at)
    VALUES (?, 'core', ?, 'eligible', '', '[]', 'apply', '', '2026-12-01')`);
  for (const [n, score] of [[31, 80], [32, 75], [33, 70], [34, 50]] as const) {
    insertInto(d, n);
    add.run(`greenhouse:acme:${n}`, score);
  }
  d.close();
  cli(['status', 'greenhouse:acme:31', 'greenhouse:acme:34', 'skipped', '--note', 'Pay: 2k a month']);
  cli(['status', 'greenhouse:acme:32', 'skipped', '--note', 'pay']);
  cli(['status', 'greenhouse:acme:33', 'skipped']);
  assert.deepEqual(JSON.parse(cli(['stats']).out).skipReasons, { pay: 2, 'not recorded': 1 });
});

test('pending --rescore gives open postings scored before the profile changed, best first, until they are scored again', () => {
  const d = openDb(join(dir, 'data', 'isbul.db'));
  const evaluate = d.prepare(`INSERT INTO evaluations (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at, kind)
    VALUES (?, 'core', ?, 'eligible', '', '[]', 'maybe', 'x', ?, ?)`);
  const add = (n: number, status: string, score: number, at: string, kind: string | null) => {
    insertInto(d, n);
    d.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(status, `greenhouse:acme:${n}`);
    evaluate.run(`greenhouse:acme:${n}`, score, at, kind);
  };
  const [before, since] = ['2026-12-10T00:00:00.000Z', '2026-12-20T00:00:00.000Z'];
  add(81, 'evaluated', 40, before, 'triage');
  add(82, 'saved', 70, before, null);
  add(83, 'evaluated', 80, before, 'check');
  add(84, 'applied', 90, before, 'triage');
  add(85, 'evaluated', 60, since, 'triage');
  add(86, 'evaluated', 55, before, 'triage');
  d.exec("UPDATE jobs SET flags = 'invisible-text: 4 removed' WHERE id = 'greenhouse:acme:86'");
  d.close();
  const ids = (...more: string[]) => (JSON.parse(cli(['pending', '--rescore', ...more]).out) as { id: string }[]).map((p) => p.id);
  assert.deepEqual(ids(), [], 'no profile, nothing outdated');

  const profile = join(dir, 'profile', 'profile.md');
  mkdirSync(join(dir, 'profile'));
  writeFileSync(profile, '# Ada');
  utimesSync(profile, new Date('2026-12-15'), new Date('2026-12-15'));
  assert.deepEqual(ids(), ['greenhouse:acme:82', 'greenhouse:acme:81']);
  assert.deepEqual(ids('--flagged'), ['greenhouse:acme:86', 'greenhouse:acme:82', 'greenhouse:acme:81'], 'flagged ones first, once allowed');
  assert.deepEqual(JSON.parse(cli(['stats']).out).rescorable, { triaged: 2, goodFit: 1, flagged: 1, checked: ['greenhouse:acme:83'] });

  const evals = join(dir, 'data', 'tmp', 'evals-rescore-1.json');
  const requirements = [{ req: 'Node', status: 'met', critical: true, note: '' }];
  writeFileSync(evals, JSON.stringify([{ id: 'greenhouse:acme:82', lane: 'core', score: 75, remote: 'eligible', remoteEvidence: '', requirements, verdict: 'apply', summary: 'x' }]));
  assert.equal(cli(['save-evals', evals]).status, 0);
  assert.deepEqual(ids(), ['greenhouse:acme:81']);

  const preferences = join(dir, 'tercihler.md');
  writeFileSync(preferences, '- Remote only');
  utimesSync(preferences, new Date('2026-12-21'), new Date('2026-12-21'));
  assert.deepEqual(ids(), ['greenhouse:acme:85', 'greenhouse:acme:81'], 'changed preferences count too');
  const after = openDb(join(dir, 'data', 'isbul.db'));
  assert.equal(after.prepare('SELECT status FROM jobs WHERE id = ?').get('greenhouse:acme:82')?.status, 'saved');
  after.close();
});

test('status keeps the date a posting was first marked applied', () => {
  const d = openDb(join(dir, 'data', 'isbul.db'));
  insertInto(d, 41);
  const applied = () => d.prepare("SELECT status, applied_at FROM jobs WHERE id = 'greenhouse:acme:41'").get() as { status: string; applied_at: string | null };
  cli(['status', 'greenhouse:acme:41', 'saved']);
  assert.equal(applied().applied_at, null);
  cli(['status', 'greenhouse:acme:41', 'applied']);
  assert.ok(Date.now() - Date.parse(applied().applied_at ?? '') < 60_000);
  d.exec("UPDATE jobs SET applied_at = '2026-11-01T08:00:00.000Z' WHERE id = 'greenhouse:acme:41'");
  for (const status of ['interview', 'applied']) {
    cli(['status', 'greenhouse:acme:41', status]);
    assert.deepEqual({ ...applied() }, { status, applied_at: '2026-11-01T08:00:00.000Z' });
  }
  d.close();
});

test("alive closes a posting only when its employer's page is gone, and never an application", () => {
  const d = openDb(join(dir, 'data', 'isbul.db'));
  const add = d.prepare(`INSERT INTO jobs (id, source, company, title, location, url, apply_url, description, dedupe_key, lane_hint, relevance, status, first_seen, last_seen)
    VALUES (?1, 'freehire', 'Acme', 'Engineer', 'Remote', 'https://freehire.me/jobs/' || ?1, ?2, '', ?1, 'core', 0, ?3, '', '')`);
  add.run('freehire:gone', 'https://careers.acme.test/gone', 'evaluated');
  add.run('freehire:there', 'https://careers.acme.test/there', 'evaluated');
  add.run('freehire:sent', 'https://careers.acme.test/gone', 'applied');
  // A Lever board hosted in the EU answers 404 here for an open job.
  add.run('freehire:lever', 'https://jobs.lever.co/acme/1', 'evaluated');
  const stub = join(dir, 'employer.mjs');
  writeFileSync(stub, "globalThis.fetch = async (url) => new Response('{}', { status: /careers.*gone$|jobs\\.lever/.test(url) ? 404 : 200 });");
  const { out } = cli(['alive', 'freehire:gone', 'freehire:there', 'freehire:sent', 'freehire:lever'], ['--import', pathToFileURL(stub).href]);
  const status = d.prepare("SELECT id, status FROM jobs WHERE source = 'freehire' ORDER BY id").all().map((r) => `${r.id} ${r.status}`);
  d.exec("DELETE FROM jobs WHERE source = 'freehire'");
  d.close();
  assert.match(out, /freehire:gone: closed: HTTP 404 from the employer's page; freehire:gone -> closed/);
  assert.deepEqual(status, ['freehire:gone closed', 'freehire:lever evaluated', 'freehire:sent applied', 'freehire:there evaluated']);
});

test('fetch deletes files in data/tmp older than 30 days, and no newer one or folder', () => {
  const tmp = join(dir, 'data', 'tmp');
  for (const [name, days] of [['old.json', 31], ['recent.json', 29]] as const) {
    writeFileSync(join(tmp, name), '[]');
    const at = Date.now() / 1000 - days * 86_400;
    utimesSync(join(tmp, name), at, at);
  }
  mkdirSync(join(tmp, 'mine'));
  writeFileSync(join(tmp, 'mine', 'cv.md'), '# Ada');
  utimesSync(join(tmp, 'mine'), 100, 100);
  const stub = join(dir, 'empty.mjs');
  writeFileSync(stub, `globalThis.fetch = async () => new Response('{"jobs":[]}');`);
  assert.equal(cli(['fetch', '--only', 'remotive'], ['--import', pathToFileURL(stub).href]).status, 0);
  assert.equal(existsSync(join(tmp, 'old.json')), false);
  assert.equal(existsSync(join(tmp, 'recent.json')), true);
  assert.equal(existsSync(join(tmp, 'mine', 'cv.md')), true);
});

test('use-general --force deletes the notes of the tailored CV it replaces, and without --force keeps both', () => {
  const folder = join(dir, 'out', 'greenhouse_acme_1');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(dir, 'out', 'general'), { recursive: true });
  writeFileSync(join(dir, 'out', 'general', 'cv.md'), '# General');
  writeFileSync(join(folder, 'notes.md'), 'Written before any CV');
  cli(['use-general', 'greenhouse:acme:1']);
  assert.equal(readFileSync(join(folder, 'cv.md'), 'utf8'), '# General');
  assert.equal(existsSync(join(folder, 'notes.md')), true, 'no CV was there to replace');
  writeFileSync(join(folder, 'cv.md'), '# Tailored');
  cli(['use-general', 'greenhouse:acme:1']);
  assert.equal(readFileSync(join(folder, 'cv.md'), 'utf8'), '# Tailored');
  assert.equal(existsSync(join(folder, 'notes.md')), true);
  cli(['use-general', 'greenhouse:acme:1', '--force']);
  assert.equal(readFileSync(join(folder, 'cv.md'), 'utf8'), '# General');
  assert.equal(existsSync(join(folder, 'notes.md')), false);
});
