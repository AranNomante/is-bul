import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDb, ROOT, twinLookup } from './db.ts';
import { dropReason, prefilter } from './filter.ts';
import { guard } from './guard.ts';
import { getStatus } from './http.ts';
import { appliedPostings } from './inbox.ts';
import { checkMail, readAndDelete } from './mail.ts';
import { addEvent, KIND_STATUS, SILENT_DAYS, silentApplications, writeFollowup } from './outcome.ts';
import { extractPdfText, fillContact, findBrowser, findPandoc, findPdftotext, markdownToPdf, parseCheck, pdfPages } from './pdf.ts';
import { renderDashboard, reportData, STATUSES } from './report.ts';
import { type Alive, aliveRequest, judgeAlive } from './sources/alive.ts';
import { fetchGreenhouseQuestions } from './sources/greenhouse.ts';
import { sourceTasks } from './sources/index.ts';
import { parseWebResults } from './sources/websearch.ts';
import { dedupeKey, mergeLocations } from './text.ts';
import type { Config, RawJob } from './types.ts';
import { evalRows, GOOD_FIT_SCORE, rankGaps } from './upskill.ts';

const USAGE = `is-bul (run from the repository root)

  node src/cli.ts fetch [--only <source key>] [--force]
      Fetch every source, remove invisible characters and flag hidden text or lines addressed to an AI, pre-filter
      (age, blocked companies, AI interviews, location, lane), store new postings; then delete stored postings not yet
      acted on that the pre-filter now drops, and list the flagged postings waiting for triage.
  node src/cli.ts websearch-save <file.json>
      Store the web-posting-search agent's results (source websearch) through the same check, pre-filter and dedupe:
      only single postings on an ATS host or a company's own career page; LinkedIn, Indeed and Glassdoor are rejected.
  node src/cli.ts pending [--lane core|diploma|easy] [--limit 10] [--offset 0] [--chars 3500] [--flagged] [--out <file>]
      Untriaged postings as JSON, most relevant first; flagged postings only with --flagged, after the owner allows it.
  node src/cli.ts show <id|url> [--out <file>]
      One posting with its evaluation and flags, as JSON.
      With --out, pending and show write the JSON to the file and print one line.
  node src/cli.ts save-evals <file.json>
      Store evaluations: a JSON array, or one object.
  node src/cli.ts list [--lane L] [--min 0] [--verdict V] [--status S] [--days N] [--limit 30] [--json]
      Evaluated postings, newest first and best score first among equal ages, with each posting's age in days
      (since first published, or first seen when the source gives no date); --days counts back from the evaluation date.
  node src/cli.ts status <id> <status> [--note "..."]
      Track an application. Status: new|evaluated|saved|applied|interview|offer|rejected|skipped|closed.
      The first time a posting is marked applied, the date is kept for outcome --silent.
  node src/cli.ts outcome <id> <kind> [date] [notes...] [--set-status]
      Record what came of an application. Kind: reply|rejection|interview|offer|followup_sent|other; date YYYY-MM-DD,
      default today. The status is kept unless --set-status (rejection, offer and interview only) sets the matching one.
  node src/cli.ts outcome <id>
      A posting's recorded events, oldest first.
  node src/cli.ts outcome --silent [days]
      Applied postings with no event recorded <days> or more days after applying (default 14), with a follow-up draft
      written to out/<id>/followup.md where that folder exists and holds none. Nothing is ever sent.
  node src/cli.ts applied [--json]
      Postings waiting for news (status applied or interview), read-only, for the inbox skill's mail search: applied date
      (~ when not recorded: the evaluation date), Gmail after: date, URL host and board token, the company's own domains,
      the To address of out/<id>/email.md, and the events already recorded.
  node src/cli.ts mail-check <file> [<file>]
      Checks one employer mail before /reply drafts an answer or /inbox reads it in full: text the reader does not see
      (hidden by style or attribute, in comments, or only in the plain-text part), invisible characters, lines addressed
      to an AI (also in attributes, script, style and title), and links whose text shows another site; lists the
      domains it links to. A .html file is the HTML part, any other the plain text. Only files in data/tmp, and they
      are deleted after reading: no mail text stays on disk.
  node src/cli.ts alive <id|url>
      One request to the posting's source: prints open, closed or unknown with the reason. On a clear closed signal
      (HTTP 404 or 410, off the Ashby board, kariyer.net's taken-down notice, freehire's closed date) a posting not yet
      acted on becomes closed. Retries a 429 or 5xx with backoff, never a 403; HN, Remotive, Remote OK and LinkedIn have
      no check.
  node src/cli.ts stats
  node src/cli.ts report [--out <file>]
      One offline HTML page from the database, read-only: funnel by status, postings by source and lane, score histogram,
      evaluations and average score per week. Written to out/dashboard.html, or --out; prints the path.
  node src/cli.ts upskill [--min-score 45] [--limit 30]
      Requirements marked missing in saved evaluations, read-only: postings at or above --min-score (good fit) where each
      is missing, how many of those require it, and all postings where it is missing; most good-fit postings first.
  node src/cli.ts form <id> [--out <file>]
      The application form's questions as JSON (Greenhouse only; other sources have no public form API).
  node src/cli.ts pdf <id|folder>
      cv.md and cover-letter.md of out/<id>/ (or the folder) to <Name>-CV.pdf and <Name>-Cover-Letter.pdf,
      contact details filled from config.json, leftover brackets and TODOs and a CV over two pages flagged;
      email.md, if there, to email.txt with the same contact details; prints where to apply and what to send.
      Needs pandoc and Chrome or Edge; with pdftotext it also reads the CV PDF back and reports what an ATS would lose.`;

const LANES = ['core', 'diploma', 'easy'];
const REMOTE = ['eligible', 'not_eligible', 'unclear', 'onsite_tr', 'onsite_abroad'];
const VERDICTS = ['apply', 'maybe', 'skip'];
const REQ_STATUSES = ['met', 'partial', 'missing'];

/** What the triage and check agents write; see docs/evaluation.md. */
interface Evaluation {
  id: string;
  lane: string;
  score: number;
  remote: string;
  remoteEvidence: string;
  requirements: unknown[];
  verdict: string;
  summary: string;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);
const { values: opts, positionals: args } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    only: { type: 'string' },
    force: { type: 'boolean' },
    lane: { type: 'string' },
    limit: { type: 'string' },
    offset: { type: 'string' },
    chars: { type: 'string' },
    out: { type: 'string' },
    min: { type: 'string' },
    verdict: { type: 'string' },
    status: { type: 'string' },
    days: { type: 'string' },
    json: { type: 'boolean' },
    note: { type: 'string' },
    flagged: { type: 'boolean' },
    silent: { type: 'boolean' },
    'set-status': { type: 'boolean' },
    'min-score': { type: 'string' },
  },
});
for (const [name, allowed] of [['lane', LANES], ['verdict', VERDICTS], ['status', STATUSES]] as const) {
  const v = opts[name];
  if (v !== undefined && !allowed.includes(v)) fail(`--${name} must be one of ${allowed.join('|')}`);
}

const db = openDb();
const now = () => new Date().toISOString();

function int(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n)) fail(`Expected a whole number, got "${value}"`);
  return n;
}

function arg(i: number, usage: string): string {
  const v = args[i];
  if (!v) fail(`Usage: node src/cli.ts ${usage}`);
  return v;
}

function transaction(fn: () => void): void {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

type Outcome = { key: string; jobs: RawJob[] } | { key: string; error: string } | { key: string; skipped: true };

function readConfig(): Config {
  const configPath = join(ROOT, 'config.json');
  if (!existsSync(configPath)) fail('config.json is missing: run /profile, or copy config.example.json to config.json and fill it in');
  return JSON.parse(readFileSync(configPath, 'utf8')) as Config;
}

/**
 * Deletes stored postings the owner has not acted on (status new or evaluated, no `out/<id>/` folder, no recorded event) that the
 * pre-filter now drops: older than MAX_AGE_DAYS, a blocked company, an AI interview, or a blocked country. They would only cost triage tokens.
 */
function removeDropped(config: Config): string {
  const rows = db
    .prepare(`SELECT id, company, url, description, location, posted_at FROM jobs
      WHERE status IN ('new', 'evaluated') AND id NOT IN (SELECT job_id FROM events)`)
    .all() as unknown as {
    id: string;
    company: string;
    url: string;
    description: string;
    location: string;
    posted_at: string | null;
  }[];
  const counts: Record<string, number> = {};
  const delEval = db.prepare('DELETE FROM evaluations WHERE job_id = ?');
  const delJob = db.prepare('DELETE FROM jobs WHERE id = ?');
  transaction(() => {
    for (const r of rows) {
      const reason = dropReason({ ...r, postedAt: r.posted_at }, config);
      // A tailored posting stays until the owner records what they did with it.
      if (!reason || existsSync(outFolder(r.id))) continue;
      delEval.run(r.id);
      delJob.run(r.id);
      counts[reason] = (counts[reason] ?? 0) + 1;
    }
  });
  const parts = Object.entries(counts).map(([reason, k]) => `${k} ${reason}`);
  return parts.length ? ` Removed from the database: ${parts.join(', ')}.` : '';
}

async function fetchAll(): Promise<void> {
  const config = readConfig();
  const lastRun = db.prepare('SELECT last_run FROM fetch_log WHERE source_key = ?');
  const tasks = sourceTasks(config).filter((t) => !opts.only || t.key === opts.only || t.key.startsWith(`${opts.only}:`));
  if (!tasks.length) fail(`No source matches "${opts.only}"`);

  const outcomes = await mapLimit(tasks, 6, async (t): Promise<Outcome> => {
    const last = lastRun.get(t.key) as { last_run: string } | undefined;
    if (!opts.force && last && Date.now() - Date.parse(last.last_run) < t.minHours * 3_600_000) {
      return { key: t.key, skipped: true };
    }
    try {
      return { key: t.key, jobs: await t.run() };
    } catch (e) {
      return { key: t.key, error: e instanceof Error ? e.message : String(e) };
    }
  });

  const ts = now();
  let added = 0;
  for (const o of outcomes) {
    if ('skipped' in o) {
      console.log(`${o.key}: skipped, fetched less than its interval ago (--force to override)`);
      continue;
    }
    if ('error' in o) {
      console.log(`${o.key}: ERROR ${o.error}`);
      continue;
    }
    added += storeJobs(config, o.key, o.jobs, ts);
  }
  reportPending(added, removeDropped(config));
}

/**
 * Stores one source's postings: the integrity check, the pre-filter, then a new row, a filled-in description, or a twin
 * row's extra city. Prints the source's counts and returns how many postings are new.
 */
function storeJobs(config: Config, sourceKey: string, jobs: RawJob[], ts: string): number {
  const stored = db.prepare('SELECT description, status FROM jobs WHERE id = ?');
  // The same role in another source, or in another city of the same source, is one row that lists the cities.
  const twinOf = twinLookup(db);
  const addCity = db.prepare('UPDATE jobs SET location = ? WHERE id = ?');
  const touch = db.prepare('UPDATE jobs SET last_seen = ? WHERE id = ?');
  // A source may first store a short description and send the full one later (kariyer.net cards, then detail pages).
  const fillIn = db.prepare('UPDATE jobs SET description = ?, posted_at = coalesce(?, posted_at), status = ?, flags = ? WHERE id = ?');
  const dropEval = db.prepare('DELETE FROM evaluations WHERE job_id = ?');
  const insert = db.prepare(`INSERT INTO jobs
    (id, source, company, title, location, remote, url, description, salary, posted_at, dedupe_key, lane_hint, relevance, first_seen, last_seen, flags)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const logRun = db.prepare(`INSERT INTO fetch_log (source_key, last_run) VALUES (?, ?)
    ON CONFLICT (source_key) DO UPDATE SET last_run = excluded.last_run`);

  let kept = 0;
  let fresh = 0;
  let duplicates = 0;
  let filled = 0;
  transaction(() => {
    for (const raw of jobs) {
      // The integrity check comes first, so the pre-filter and every agent see the cleaned text.
      const { job, flags } = guard(raw);
      const pf = prefilter(job, config);
      if (!pf) continue;
      kept++;
      const id = `${job.source}:${job.externalId}`;
      const old = stored.get(id) as { description: string; status: string } | undefined;
      if (old) {
        touch.run(ts, id);
        // Only a description that extends the stored one counts as filled in, not an edited one.
        if (job.description.length > old.description.length && job.description.startsWith(old.description)) {
          // A triage of the short text is stale: unless the owner has acted on the posting, it goes back to triage.
          const retriage = old.status === 'new' || old.status === 'evaluated';
          if (retriage) dropEval.run(id);
          fillIn.run(job.description, job.postedAt, retriage ? 'new' : old.status, flags.join('; '), id);
          filled++;
        }
        continue;
      }
      const key = dedupeKey(job.company, job.title);
      const twin = twinOf(key);
      if (twin) {
        touch.run(ts, twin.id);
        const cities = mergeLocations(twin.location, job.location);
        if (cities !== twin.location) addCity.run(cities, twin.id);
        duplicates++;
        continue;
      }
      insert.run(
        id,
        job.source,
        job.company,
        job.title,
        job.location,
        job.remote === null ? null : Number(job.remote),
        job.url,
        job.description,
        job.salary,
        job.postedAt,
        key,
        pf.lane,
        pf.relevance,
        ts,
        ts,
        flags.join('; '),
      );
      fresh++;
    }
    logRun.run(sourceKey, ts);
  });
  console.log(
    `${sourceKey}: ${jobs.length} fetched, ${kept} kept, ${fresh} new${filled ? `, ${filled} filled in` : ''}${duplicates ? `, ${duplicates} duplicates` : ''}`,
  );
  return fresh;
}

/** The postings waiting for triage, the flagged ones listed first, after `fetch` or `websearch-save`. */
function reportPending(added: number, removed: string): void {
  const { n } = db
    .prepare(`SELECT COUNT(*) AS n FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id WHERE e.job_id IS NULL AND j.status = 'new'`)
    .get() as { n: number };
  const flagged = db
    .prepare(`SELECT j.id, j.company, j.title, j.flags FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
      WHERE e.job_id IS NULL AND j.status = 'new' AND j.flags != '' ORDER BY j.first_seen DESC`)
    .all() as unknown as { id: string; company: string; title: string; flags: string }[];
  if (flagged.length) {
    console.log(`\nFLAGGED, left out of triage until the owner allows it (pending --flagged): ${flagged.length}`);
    for (const f of flagged) console.log(`  ${f.id} ${f.company} - ${f.title}: ${f.flags}`);
  }
  console.log(`\n${added} new postings; ${n} waiting for triage${flagged.length ? `, ${flagged.length} of them flagged` : ''}.${removed}`);
}

/** Stores the `web-posting-search` agent's results through the same check, pre-filter and dedupe as `fetch`. */
function websearchSave(file: string): void {
  const config = readConfig();
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`${file}: ${e instanceof Error ? e.message : e}`);
  }
  if (!Array.isArray(parsed)) fail(`${file}: expected a JSON array of search results`);
  const { jobs, rejected } = parseWebResults(parsed);
  if (rejected.length) console.log(`${rejected.length} rejected:\n${rejected.map((r) => `  ${r}`).join('\n')}`);
  reportPending(storeJobs(config, 'websearch', jobs, now()), '');
}

/** Prints JSON, or with --out writes it to a file and prints one line, so a subagent can read it without it passing through the caller. */
function emit(data: unknown, note: string): void {
  const json = JSON.stringify(data, null, 2);
  if (opts.out) {
    writeFileSync(opts.out, json);
    console.log(`${note} -> ${opts.out}`);
  } else {
    console.log(json);
  }
}

function pending(): void {
  const chars = int(opts.chars, 3500);
  const rows = db
    .prepare(`SELECT j.id, j.company, j.title, j.location, j.lane_hint AS laneHint, j.salary, j.posted_at AS postedAt, j.url, j.description
      FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
      WHERE e.job_id IS NULL AND j.status = 'new' AND (?1 IS NULL OR j.lane_hint = ?1) AND (?4 OR j.flags = '')
      ORDER BY j.relevance DESC, j.first_seen DESC
      LIMIT ?2 OFFSET ?3`)
    .all(opts.lane ?? null, int(opts.limit, 10), int(opts.offset, 0), opts.flagged ? 1 : 0);
  for (const r of rows) {
    const d = String(r.description);
    if (d.length > chars) r.description = `${d.slice(0, chars)} [...]`;
  }
  emit(rows, `${rows.length} postings`);
}

function show(ref: string): void {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ? OR url = ?').get(ref, ref);
  if (!job) fail(`No posting with id or URL ${ref}`);
  const evaluation = db.prepare('SELECT * FROM evaluations WHERE job_id = ?').get(String(job.id));
  if (evaluation) evaluation.requirements = JSON.parse(String(evaluation.requirements));
  emit({ ...job, evaluation: evaluation ?? null }, `${job.company} - ${job.title}${job.flags ? ` (FLAGGED: ${job.flags})` : ''}`);
}

function validate(v: unknown): string | null {
  if (!v || typeof v !== 'object') return 'not an object';
  const e = v as Record<string, unknown>;
  if (typeof e.id !== 'string') return 'id must be a string';
  if (!LANES.includes(e.lane as string)) return `lane must be ${LANES.join('|')}`;
  if (typeof e.score !== 'number' || !Number.isInteger(e.score) || e.score < 0 || e.score > 100) {
    return 'score must be a whole number from 0 to 100';
  }
  if (!REMOTE.includes(e.remote as string)) return `remote must be ${REMOTE.join('|')}`;
  if (typeof e.remoteEvidence !== 'string') return 'remoteEvidence must be a string';
  if (!VERDICTS.includes(e.verdict as string)) return `verdict must be ${VERDICTS.join('|')}`;
  if (typeof e.summary !== 'string' || !e.summary.trim()) return 'summary must be a non-empty string';
  if (!Array.isArray(e.requirements) || e.requirements.length === 0) return 'requirements must be a non-empty array';
  for (const r of e.requirements as Record<string, unknown>[]) {
    if (typeof r?.req !== 'string' || !REQ_STATUSES.includes(r.status as string) || typeof r.critical !== 'boolean' || typeof r.note !== 'string') {
      return 'every requirement needs req (string), status (met|partial|missing), critical (boolean) and note (string)';
    }
  }
  return null;
}

function saveEvals(file: string): void {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const exists = db.prepare('SELECT 1 FROM jobs WHERE id = ?');
  const upsert = db.prepare(`INSERT INTO evaluations
    (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (job_id) DO UPDATE SET lane = excluded.lane, score = excluded.score, remote = excluded.remote,
      remote_evidence = excluded.remote_evidence, requirements = excluded.requirements, verdict = excluded.verdict,
      summary = excluded.summary, evaluated_at = excluded.evaluated_at`);
  const markEvaluated = db.prepare(`UPDATE jobs SET status = 'evaluated' WHERE id = ? AND status = 'new'`);
  const errors: string[] = [];
  let saved = 0;
  const ts = now();
  transaction(() => {
    items.forEach((item, i) => {
      const problem = validate(item);
      const label = `#${i} ${typeof (item as { id?: unknown })?.id === 'string' ? (item as { id: string }).id : ''}`;
      if (problem) {
        errors.push(`${label}: ${problem}`);
        return;
      }
      const e = item as Evaluation;
      if (!exists.get(e.id)) {
        errors.push(`${label}: no such posting`);
        return;
      }
      upsert.run(e.id, e.lane, e.score, e.remote, e.remoteEvidence, JSON.stringify(e.requirements), e.verdict, e.summary, ts);
      markEvaluated.run(e.id);
      saved++;
    });
  });
  console.log(`${saved} evaluation(s) saved.`);
  if (errors.length) {
    console.error(`${errors.length} rejected:\n${errors.join('\n')}`);
    process.exitCode = 1;
  }
}

interface ListRow {
  id: string;
  company: string;
  title: string;
  url: string;
  status: string;
  lane: string;
  score: number;
  remote: string;
  verdict: string;
  summary: string;
  /** First published, or first seen here when the source gives no date. */
  posted: string;
  /** Days since `posted`. */
  age_days: number;
}

function list(): void {
  const since = opts.days ? new Date(Date.now() - int(opts.days, 0) * 86_400_000).toISOString() : '';
  // Newest posting first, since most hiring happens in a posting's first weeks; equal ages: the higher score first.
  const rows = (
    db
      .prepare(`SELECT j.id, j.company, j.title, j.url, j.status, e.lane, e.score, e.remote, e.verdict, e.summary,
          COALESCE(j.posted_at, j.first_seen) AS posted
        FROM jobs j JOIN evaluations e ON e.job_id = j.id
        WHERE (?1 IS NULL OR e.lane = ?1) AND e.score >= ?2 AND (?3 IS NULL OR e.verdict = ?3)
          AND (?4 IS NULL OR j.status = ?4) AND e.evaluated_at >= ?5
        ORDER BY posted DESC, e.score DESC
        LIMIT ?6`)
      .all(opts.lane ?? null, int(opts.min, 0), opts.verdict ?? null, opts.status ?? null, since, int(opts.limit, 30)) as unknown as Omit<ListRow, 'age_days'>[]
  ).map((r) => ({ ...r, age_days: Math.max(0, Math.floor((Date.now() - Date.parse(r.posted)) / 86_400_000)) }));
  if (opts.json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (!rows.length) {
    console.log('No evaluated postings match.');
    return;
  }
  for (const r of rows) {
    console.log(`${String(r.score).padStart(3)} ${r.verdict.padEnd(5)} ${r.lane.padEnd(8)} ${r.remote.padEnd(13)} ${`${r.age_days}d`.padStart(4)} ${r.company} - ${r.title}`);
    console.log(`    ${r.summary}`);
    console.log(`    ${r.url}  [${r.id}] ${r.status}`);
  }
}

function setStatus(id: string, status: string): void {
  if (!STATUSES.includes(status)) fail(`Status must be one of ${STATUSES.join('|')}`);
  const note = opts.note ? `${now().slice(0, 10)} ${status}: ${opts.note}\n` : '';
  // The first time a posting is marked applied is kept: `outcome --silent` counts from it.
  const { changes } = db
    .prepare(`UPDATE jobs SET status = ?1, notes = notes || ?2,
      applied_at = CASE WHEN ?1 = 'applied' THEN coalesce(applied_at, ?3) ELSE applied_at END WHERE id = ?4`)
    .run(status, note, now(), id);
  if (!changes) fail(`No posting with id ${id}`);
  console.log(`${id} -> ${status}`);
}

/** `outcome <id> <kind> [date] [notes...]`, `outcome <id>` or `outcome --silent [days]`. */
function outcome(): void {
  if (opts.silent) {
    silent(args[0]);
    return;
  }
  const usage = 'outcome <id> [<kind> [date] [notes...] [--set-status]] | outcome --silent [days]';
  const id = arg(0, usage);
  if (args.length === 1) {
    listEvents(id);
    return;
  }
  const kind = arg(1, usage);
  // Anything starting with a digit is the date, so a mistyped one fails instead of becoming a note.
  const dated = /^\d/.test(args[2] ?? '');
  const date = dated ? (args[2] as string) : now().slice(0, 10);
  const notes = args.slice(dated ? 3 : 2).join(' ');
  let r: ReturnType<typeof addEvent>;
  try {
    r = addEvent(db, id, kind, date, notes, opts['set-status']);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  console.log(`${id} ${r.company} - ${r.title}: ${kind} on ${date} recorded${notes ? ` (${notes})` : ''}.`);
  const target = KIND_STATUS[kind];
  if (r.after !== r.before) console.log(`Status: ${r.before} -> ${r.after}.`);
  else if (target && target !== r.before) console.log(`Status kept: ${r.before}. To change it: node src/cli.ts status ${id} ${target}`);
  else console.log(`Status: ${r.before}.`);
}

function listEvents(id: string): void {
  const job = db.prepare('SELECT company, title, status, applied_at FROM jobs WHERE id = ?').get(id) as
    | { company: string; title: string; status: string; applied_at: string | null }
    | undefined;
  if (!job) fail(`No posting with id ${id}`);
  const rows = db.prepare('SELECT date, kind, notes FROM events WHERE job_id = ? ORDER BY date, id').all(id) as unknown as { date: string; kind: string; notes: string }[];
  console.log(`${job.company} - ${job.title}: status ${job.status}${job.applied_at ? `, marked applied ${job.applied_at.slice(0, 10)}` : ''}`);
  if (!rows.length) console.log('No events recorded.');
  for (const r of rows) console.log(`  ${r.date} ${r.kind.padEnd(13)} ${r.notes}`.trimEnd());
}

function silent(daysArg: string | undefined): void {
  const days = int(daysArg, SILENT_DAYS);
  if (days < 0) fail('Days must be 0 or more');
  const rows = silentApplications(db, days, now().slice(0, 10));
  const rule = `no event recorded ${days} or more days after applying (default ${SILENT_DAYS}; outcome --silent <days> for another)`;
  if (!rows.length) {
    console.log(`No applied posting with ${rule}.`);
    return;
  }
  const { contact } = readConfig();
  console.log(`Applied, ${rule}: ${rows.length}`);
  for (const r of rows) {
    const { file, result } = writeFollowup(r, outFolder(r.id), contact);
    const applied = r.estimated ? `applied ~${r.applied} (not recorded: its evaluation date)` : `applied ${r.applied}`;
    console.log(`  ${r.id} ${r.company} - ${r.title}: ${applied}, ${r.days} day${r.days === 1 ? '' : 's'} ago`);
    if (result === 'written') console.log(`    draft: ${file}`);
    else if (result === 'exists') console.log(`    draft already there, left as it is: ${file}`);
    else console.log(`    no out folder: a draft would go to ${file}; nothing written`);
  }
  console.log('Drafts are templates: check the date and address, edit, and send them yourself; is-bul sends nothing.');
  console.log('After sending one: node src/cli.ts outcome <id> followup_sent');
}

function applied(): void {
  const rows = appliedPostings(db, outFolder);
  if (opts.json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (!rows.length) {
    console.log('No posting with status applied or interview.');
    return;
  }
  console.log(`Waiting for news (applied or interview): ${rows.length}`);
  for (const r of rows) {
    console.log(`  ${r.id} ${r.status} ${r.estimated ? '~' : ''}${r.applied} ${r.company} - ${r.title}`);
    const hints = [`after:${r.after}`, `host ${r.host || '-'}`, r.token && `token ${r.token}`, r.domains.length && `domains ${r.domains.join(' ')}`, r.emailTo.length && `to ${r.emailTo.join(' ')}`];
    const events = r.events.map((e) => `${e.date} ${e.kind}`).join(', ');
    console.log(`    ${hints.filter(Boolean).join(', ')}${events ? `; events: ${events}` : ''}`);
  }
}

/** `mail-check <file> [<file>]`: the files are read and deleted (src/mail.ts); the result is warnings only. */
function mailCheck(files: string[]): void {
  if (!files.length || files.length > 2) fail('Usage: node src/cli.ts mail-check <file> [<file>]');
  let texts: string[];
  try {
    texts = readAndDelete(files, join(ROOT, 'data', 'tmp'));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const parts: { html?: string; plain?: string } = {};
  files.forEach((f, i) => {
    if (/\.html?$/i.test(f)) parts.html = texts[i];
    else parts.plain = texts[i];
  });
  const { flags, linkHosts } = checkMail(parts);
  console.log(
    flags.length
      ? `mail-check: ${flags.length} flag${flags.length === 1 ? '' : 's'}\n${flags.map((f) => `  - ${f}`).join('\n')}`
      : 'mail-check: nothing hidden, no invisible characters, no lines addressed to an AI, no misleading links.',
  );
  if (linkHosts.length) console.log(`Links go to: ${linkHosts.join(', ')}`);
  console.log(`Deleted: ${files.join(', ')}`);
}

async function alive(ref: string): Promise<void> {
  const job = db.prepare('SELECT id, source, url, status FROM jobs WHERE id = ? OR url = ?').get(ref, ref) as
    | { id: string; source: string; url: string; status: string }
    | undefined;
  if (!job) fail(`No posting with id or URL ${ref}`);
  const request = aliveRequest(job);
  if (!request) {
    console.log(`unknown: no closed check for ${job.source}`);
    return;
  }
  let result: Alive;
  try {
    const { status, body } = await getStatus(request.url, request.accept);
    result = judgeAlive(job, status, body);
  } catch (e) {
    result = { state: 'unknown', reason: e instanceof Error ? e.message : String(e) };
  }
  // An application keeps its status; only a posting the owner has not acted on becomes closed.
  let marked = '';
  if (result.state === 'closed' && ['new', 'evaluated', 'saved'].includes(job.status)) {
    db.prepare(`UPDATE jobs SET status = 'closed', notes = notes || ? WHERE id = ?`).run(`${now().slice(0, 10)} closed: ${result.reason}\n`, job.id);
    marked = `; ${job.id} -> closed`;
  } else if (result.state === 'closed') {
    marked = `; status ${job.status} kept`;
  }
  console.log(`${result.state}: ${result.reason}${marked}`);
}

function stats(): void {
  const q = (sql: string) => db.prepare(sql).all();
  console.log(
    JSON.stringify(
      {
        bySource: q('SELECT source, COUNT(*) AS n FROM jobs GROUP BY source ORDER BY n DESC'),
        byStatus: q('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status ORDER BY n DESC'),
        pendingByLane: q(`SELECT j.lane_hint AS lane, COUNT(*) AS n FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
          WHERE e.job_id IS NULL AND j.status = 'new' GROUP BY j.lane_hint`),
        verdictsByLane: q('SELECT lane, verdict, COUNT(*) AS n FROM evaluations GROUP BY lane, verdict ORDER BY lane, verdict'),
      },
      null,
      2,
    ),
  );
}

function report(): void {
  const file = resolve(opts.out ?? join(ROOT, 'out', 'dashboard.html'));
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, renderDashboard(reportData(db), now().slice(0, 10)));
  console.log(`Wrote ${file}`);
}

function upskill(): void {
  const minScore = int(opts['min-score'], GOOD_FIT_SCORE);
  const rows = evalRows(db);
  const gaps = rankGaps(rows, minScore);
  const good = rows.filter((r) => r.score >= minScore).length;
  console.log(`${rows.length} evaluation(s), ${good} good fit (score >= ${minScore}), ${gaps.length} distinct missing requirement(s).`);
  if (!gaps.length) return;
  console.log('good critical total  requirement');
  for (const g of gaps.slice(0, int(opts.limit, 30))) {
    console.log(`${String(g.good).padStart(4)} ${String(g.critical).padStart(8)} ${String(g.total).padStart(5)}  ${g.req}`);
  }
}

/** Folder for a stored posting: `out/<id>/`, with `:` replaced (Windows paths cannot hold it). */
function outFolder(id: string): string {
  return join(ROOT, 'out', id.replaceAll(':', '_'));
}

async function form(id: string): Promise<void> {
  const job = db.prepare('SELECT id, source, company, title, url FROM jobs WHERE id = ?').get(id) as
    | { id: string; source: string; company: string; title: string; url: string }
    | undefined;
  if (!job) fail(`No posting with id ${id}`);
  const [, token, jobId] = job.id.split(':');
  if (job.source !== 'greenhouse' || !token || !jobId) {
    console.log(`No form API for ${job.source}; read the form in the browser: ${job.url}`);
    return;
  }
  const questions = await fetchGreenhouseQuestions(token, jobId);
  emit({ id: job.id, company: job.company, title: job.title, url: job.url, from: 'Greenhouse Job Board API', questions }, `${job.company} - ${job.title}: ${questions.length} questions`);
}

function pdf(ref: string): void {
  const job = db.prepare('SELECT id, company, title, url, status, description FROM jobs WHERE id = ? OR url = ?').get(ref, ref) as
    | { id: string; company: string; title: string; url: string; status: string; description: string }
    | undefined;
  // Absolute, because the headless browser resolves a relative --print-to-pdf path against its own directory.
  const folder = job ? outFolder(job.id) : resolve(ref);
  if (!existsSync(join(folder, 'cv.md'))) fail(`No cv.md in ${folder}: run /tailor or /cv first`);
  const pandoc = findPandoc();
  const browser = findBrowser();
  if (!pandoc) fail('pandoc not found: install it (https://pandoc.org/installing.html), or paste the Markdown into Google Docs and download it as PDF');
  if (!browser) fail('No Chrome or Edge found to print the PDF: install one, or paste the Markdown into Google Docs and download it as PDF');
  const tmp = join(ROOT, 'data', 'tmp');
  mkdirSync(tmp, { recursive: true });
  const { contact, keywords } = readConfig();
  const pdftotext = findPdftotext();
  const missing = new Set<string>();
  const files: string[] = [];
  const warnings: string[] = [];
  const parseReport: string[] = [];
  for (const name of ['cv', 'cover-letter'] as const) {
    if (!existsSync(join(folder, `${name}.md`))) continue;
    const out = markdownToPdf(folder, name, contact, tmp, { pandoc, browser });
    out.missing.forEach((m) => missing.add(m));
    if (out.leftovers.length) warnings.push(`${name}.md still holds ${out.leftovers.join(', ')}: fix it before sending, then run pdf again`);
    const pages = name === 'cv' ? pdfPages(readFileSync(out.pdf)) : null;
    if (pages && pages > 2) warnings.push(`the CV runs to ${pages} pages: shorten cv.md to two, then run pdf again`);
    files.push(out.pdf);
    if (name !== 'cv') continue;
    // Warnings only: a parse problem never stops pdf.
    if (!pdftotext) {
      warnings.push('pdftotext not found, parse check skipped (it comes with poppler, https://poppler.freedesktop.org)');
      continue;
    }
    try {
      const problems = parseCheck(out.filled, extractPdfText(out.pdf, pdftotext), { contact, posting: job?.description, keywords });
      parseReport.push(...(problems.length ? problems : ['name, headings, dates and contact details read back in order']));
    } catch (e) {
      warnings.push(`parse check skipped: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (job) console.log(`${job.company} - ${job.title}\nApply at: ${job.url}`);
  console.log(`Send:\n${files.map((f) => `  ${f}`).join('\n')}`);
  // A general CV from /cv (out/general*) never has a cover letter.
  if (!existsSync(join(folder, 'cover-letter.md')) && !basename(folder).startsWith('general')) console.log('No cover letter: the form does not ask for one');
  if (existsSync(join(folder, 'form.md'))) console.log(`Form answers: ${join(folder, 'form.md')}`);
  if (existsSync(join(folder, 'email.md'))) {
    // An application by email (kariyer.net postings): the same placeholders, filled into a copy the owner sends from their own mail.
    const { text, missing: left } = fillContact(readFileSync(join(folder, 'email.md'), 'utf8'), contact);
    left.forEach((m) => missing.add(m));
    writeFileSync(join(folder, 'email.txt'), text);
    console.log(`Email to send from your own mail: ${join(folder, 'email.txt')}`);
  }
  console.log(`Read before sending: ${join(folder, 'notes.md')}`);
  warnings.forEach((w) => console.log(`WARNING: ${w}`));
  if (parseReport.length) console.log(`ATS parse check of the CV PDF (pdftotext):\n${parseReport.map((l) => `  - ${l}`).join('\n')}`);
  if (missing.size) console.log(`Left out, not in config.json "contact": ${[...missing].join(' ')}. Add them there and run pdf again to include them`);
  if (job && !['applied', 'interview', 'offer', 'rejected'].includes(job.status)) console.log(`After applying: node src/cli.ts status ${job.id} applied`);
}

switch (command) {
  case 'fetch':
    await fetchAll();
    break;
  case 'websearch-save':
    websearchSave(arg(0, 'websearch-save <file.json>'));
    break;
  case 'pending':
    pending();
    break;
  case 'show':
    show(arg(0, 'show <id|url>'));
    break;
  case 'save-evals':
    saveEvals(arg(0, 'save-evals <file.json>'));
    break;
  case 'list':
    list();
    break;
  case 'status':
    setStatus(arg(0, 'status <id> <status>'), arg(1, 'status <id> <status>'));
    break;
  case 'outcome':
    outcome();
    break;
  case 'applied':
    applied();
    break;
  case 'mail-check':
    mailCheck(args);
    break;
  case 'alive':
    await alive(arg(0, 'alive <id|url>'));
    break;
  case 'stats':
    stats();
    break;
  case 'report':
    report();
    break;
  case 'upskill':
    upskill();
    break;
  case 'form':
    await form(arg(0, 'form <id>'));
    break;
  case 'pdf':
    pdf(arg(0, 'pdf <id|folder>'));
    break;
  default:
    console.log(USAGE);
}
