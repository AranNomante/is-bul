import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { agentTarget, type AiTarget, type Posting, runAgent, scoreBatch } from './ai.ts';
import { openDb, ROOT } from './db.ts';
import { LANES, saveEvaluations, validate, VERDICTS } from './evals.ts';
import { mapLimit, refusedHosts, statusAsker } from './http.ts';
import { appliedPostings } from './inbox.ts';
import { checkMail, mailParts, readAndDelete } from './mail.ts';
import { addEvent, KIND_STATUS, localDate, SILENT_DAYS, silentApplications, writeFollowup } from './outcome.ts';
import { extractPdfText, fillContact, findBrowser, findPandoc, findPdftotext, keywordFit, markdownToPdf, parseCheck, pdfPages, sourceCvPath } from './pdf.ts';
import { openInBrowser, writeFiller } from './filler.ts';
// @ts-expect-error: plain JavaScript, since the browser loads it as it is.
import { pageKey } from './filler/match.js';
import { AGE_DAYS, FRESH_POINTS, type ListRow, listTable, ORDER } from './list.ts';
import { cvKind, renderDashboard, replyVerdict, reportData, STATUSES } from './report.ts';
import { answerPrompts, type FormRead, nextStep, USUAL_FIELDS } from './prepare.ts';
import { applySheet, claimsNoLetter, formAnswers, type SheetJob, sheetFiles } from './sheet.ts';
import { type Alive, aliveRequest, boardJob, judgeAlive } from './sources/alive.ts';
import { fetchLeverQuestions, fetchRecruiteeQuestions, formHost, formPage, openQuestions, OWNER_LINK_SOURCES, permitQuestion, videoQuestion } from './sources/forms.ts';
import { fetchGreenhouseQuestions } from './sources/greenhouse.ts';
import { sourceTasks } from './sources/index.ts';
import { PAUSE_MS } from './sources/kariyer.ts';
import { parseWebResults } from './sources/websearch.ts';
import { logFetch, removeDropped, storeJobs } from './store.ts';
import { excerpt, hiringEmail, sameCompany } from './text.ts';
import type { Config } from './types.ts';
import { evalRows, GOOD_FIT_SCORE, rankGaps } from './upskill.ts';

const USAGE = `is-bul (run from the repository root)

  node src/cli.ts fetch [--only <source key>] [--force]
      Fetch every source, remove invisible characters and flag hidden text or lines addressed to an AI, pre-filter
      (age, blocked companies, AI interviews, location, lane), store new postings; then delete stored postings not yet
      acted on that the pre-filter now drops, move the untriaged ones to the lane config.json now gives them, and count
      what waits for triage per lane (--lane triages only its own), the flagged postings listed. Files in data/tmp older
      than 30 days are deleted. A site that answered 403 to any command in the last 12 h is left alone, also with --force.
      A posting left out because you skipped, or were rejected for, an older one with the same company and title is named
      with its link for 7 days after it was published.
  node src/cli.ts websearch-save <file.json>
      Store the web-posting-search agent's results (source websearch) through the same check, pre-filter and dedupe:
      only single postings on an ATS host or a company's own career page; LinkedIn, Indeed and Glassdoor are rejected.
      A file in data/tmp is then deleted.
  node src/cli.ts pending [--lane core|diploma|easy] [--limit 10] [--offset 0] [--batches 1] [--chars 3500] [--flagged] [--rescore] [--out <file>]
      Untriaged postings as JSON, most relevant first, a direct application link counting like one keyword in the title, a
      posting of the last week like one more and one of the last 3 days like two;
      flagged postings only with --flagged, after the owner allows it.
      A description over --chars loses its boilerplate lines first, then keeps its opening and the later lines that name
      requirements, location or pay; "[...]" marks a gap. --batches N writes up to N files of --limit postings each, to
      --out with {n} for the batch number (data/tmp/batch-{n}.json), and no file for an empty batch.
      --rescore gives the evaluated and saved postings scored before profile/profile.md or tercihler.md last changed instead,
      best score first (with --flagged, the flagged ones before the rest); each keeps its evaluation until save-evals replaces it. One with a detailed check is left out: check it again.
  node src/cli.ts show <id|url> [<id|url>...] [--out <file>] [--alive] [--fit [--from out/general]]
      Postings with their evaluation and flags, as JSON. For several, --out names the files with {id} for the posting id,
      ":" written as "_" (data/tmp/apply-{id}.json). --alive then runs alive on them, in the same call. --fit adds cvFit:
      which of config.json's keywords the posting names are on the general CV (out/general/cv.md, or --from's) and which
      are not, the keyword match an ATS makes. hiringEmail is the address the posting gives for applications, when it has one.
      With --out, pending and show write the JSON to files and print one line each.
  node src/cli.ts save-evals <file.json> [<file.json>...] [--check] [--out <file>]
      Store evaluations: each file a JSON array, or one object. --check marks detailed checks (job-checker): a check
      replaces a triage and keeps the triage's score and verdict beside it; a triage never replaces a check.
      --out then writes the saved postings as show --out does, with the new evaluation. A file in data/tmp is then
      deleted; its rejected evaluations stay pending. From evals-<x>.json only the postings of batch-<x>.json are
      taken, when that file is there.
  node src/cli.ts triage [--lane core|diploma|easy] [--limit 25] [--batches 4] [--flagged] [--rescore] [--ai <platform>] [--model <model>] [--compare]
      pending, the job-triage agent and save-evals in one command, with the agent on another AI platform's API: up to
      --batches batches of --limit postings (on a local server one after another, 5 postings each). A posting without a valid
      evaluation stays pending. --compare instead scores the postings that have a detailed check, saves nothing, and prints how
      often the model agrees with the check, next to the stored triage.
  node src/cli.ts agent <name> "<prompt>" ["<next line of the prompt>"...] [--ai <platform>] [--model <model>]
      One agent of .claude/agents on another AI platform's API, with the prompt the skills give it: the files it reads are
      sent along, the files the prompt names are written. Not company-contact, web-posting-search or outreach, which need the web.
      For both, --ai openai|google|anthropic|openrouter|ollama, or "ai" in config.json; the API key comes from the environment.
  node src/cli.ts list [--lane L] [--min 0] [--verdict V] [--status S] [--days N] [--limit 30] [--direct] [--alive] [--sort newest|score] [--table|--json]
      Evaluated postings, newest first and best score first among equal ages (--sort score: best score first, then
      freshest, then remote before on-site; without --sort, config.json's application.listSort), with each posting's age in days (since first published, or first seen when
      the source gives no date); --days counts back from the evaluation date. --table prints a numbered Markdown table with
      each posting's link, new postings (3 days) and those over 14 days old marked; its Form column says what applying takes: how many questions the
      form requires beyond name, contact details and CV, "direct" when that is unknown, "email", or "your link" when the owner
      has to find the form behind the source's sign-in. --direct leaves those last ones out and counts them.
      With --table or --json, a company the owner applied to before is marked with how often and when last. --alive first runs alive on the listed
      postings that their source's last fetch, or every fetch of the last day, did not see, and leaves out the closed ones;
      those and the ones it could not check are named above the list.
  node src/cli.ts status <id> [<id>...] <status> [--note "..."]
      Track applications. Status: new|evaluated|saved|applied|interview|offer|rejected|skipped|closed.
      The first time a posting is marked applied, the date is kept for outcome --silent. With skipped, start the note with the
      reason in a word or two ("pay", "stack: Java"): stats counts them for the postings that scored 70 or more.
  node src/cli.ts outcome <id> <kind> [date] [notes...] [--set-status]
      Record what came of an application. Kind: reply|rejection|interview|offer|followup_sent|outreach_sent|other; date YYYY-MM-DD,
      default today, in the future for an interview only. The status is kept unless --set-status (rejection, offer and interview only) sets the matching one.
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
  node src/cli.ts alive <id|url> [<id|url>...]
      One request per posting to its source, and one to its employer's board or page when freehire gave it: prints open,
      closed or unknown with the reason. On a clear closed signal
      (HTTP 404 or 410, off the Ashby board, kariyer.net's taken-down notice, freehire's closed date) a posting not yet
      acted on becomes closed. Retries a 429 or 5xx with backoff, never a 403, and asks a site that answered 403,
      to any command in the last 12 h, nothing more; HN, Remotive, Remote OK and LinkedIn have no check.
  node src/cli.ts stats
      Counts by source, status and lane, how detailed checks moved the triage's scores and verdicts, why postings that
      scored 70 or more were skipped, and the open postings with an outdated score: how many pending --rescore would give, how
      many more with --flagged, and the ids of those with a detailed check.
  node src/cli.ts report [--out <file>]
      One offline HTML page from the database, read-only: funnel by status, what came of the applications (by posting age when
      sent, source, general or tailored CV, eligibility, score and lane), postings by source and lane, score histogram,
      evaluations and average score per week. Written to out/dashboard.html, or --out; prints the path.
  node src/cli.ts upskill [--min-score 45] [--limit 30] [--partial] [--out <file>]
      Requirements marked missing in saved evaluations, read-only: postings at or above --min-score (good fit) where each
      is missing, how many of those require it, and all postings where it is missing; most good-fit postings first.
      --partial counts the ones marked partly met instead, which /cv reads: what the CV may show too weakly.
  node src/cli.ts form <id> [<id>...] [--out <file>] [--url <form url>]
      The application form's questions as JSON: Greenhouse from its Job Board API, Lever from the posting's apply page,
      Recruitee from its careers API; with --out it prints the ones that need an answer written. --url names the form a
      posting's apply link led to (one posting only) and is kept as the posting's link, except for Himalayas. For several,
      --out names the files with {id}. Himalayas, LinkedIn and freehire postings without a direct link print "Owner link":
      their apply needs a sign-in, so the owner pastes the real link (then --url). A form without an API, or one that could not
      be read, prints "read the form in the browser:" with the form's own page. A question for a video answer
      or for a work permit or residence abroad is named first.
  node src/cli.ts use-general <id> [<id>...] [--from out/general] [--force]
      Copies the general CV's cv.md and its ready form answers, answers.md (both from /cv), into each posting's out/<id>/
      folder, for an application without a tailored CV; an existing cv.md is kept unless --force,
      which also deletes the notes.md written for it.
  node src/cli.ts prepare <id>[=<form url>] [<id>...] [--from out/general] [--tailor] [--flagged]
      alive, show, form and use-general for the postings the owner picked, in one command, then what is left to do: the ones
      out of the round (closed; a video or a permit abroad, marked skipped when config.json says so), the forms to read in the
      browser and where to save each, and the ready prompts for cv-tailor. Run it again once those forms are saved: a form file
      of the last day is kept. <id>=<form url> names the link the owner pasted. --tailor leaves out the general CV and the
      prompts; --flagged after the owner has allowed the flagged ones.
  node src/cli.ts cv-text [--out data/tmp/cv.txt]
      The CV PDF named on profile/profile.md's "Source CV:" line, as text (pdftotext -layout), for cv-tailor.
  node src/cli.ts pdf <id|folder> [<id|folder>...] [--sheet]
      cv.md and cover-letter.md of out/<id>/ (or the folder) to <Name>-CV.pdf and <Name>-Cover-Letter.pdf,
      contact details filled from config.json, leftover brackets and TODOs and a CV over two pages (a general one: three) flagged;
      email.md, if there, to email.txt with the same contact details; prints where to apply and what to send.
      Needs pandoc and Chrome or Edge; with pdftotext it also reads the CV PDF back and reports what an ATS would lose.
      --sheet then runs sheet --save on them, in the same call, and prints here only what needs fixing.
      Once out/filler/ exists it is brought up to date too.
  node src/cli.ts filler [<id>...]
      Writes out/filler/, a browser extension the owner loads once: on a form they opened, its button fills the empty fields
      with form.md's answers and the contact details from config.json and attaches the PDFs. It never submits. Holds every
      prepared posting not yet applied to; with ids, opens each one's form in the default browser. Prints how to load it.
  node src/cli.ts sheet <id|folder> [<id|folder>...] [--save]
      What to send and where, read-only: the posting and form URLs, the folder's files as Markdown links (to upload, edit
      and read), missing PDFs, email.txt, form.md and the "check before sending" part of notes.md. --save writes it to
      sheet.md in the folder instead, ready to copy from (contact details filled in, no source notes), and prints a few
      lines: where, what to upload, the email, the questions left to the owner, and a warning when nobody read the form.`;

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
    batches: { type: 'string' },
    chars: { type: 'string' },
    check: { type: 'boolean' },
    out: { type: 'string' },
    min: { type: 'string' },
    verdict: { type: 'string' },
    status: { type: 'string' },
    days: { type: 'string' },
    json: { type: 'boolean' },
    note: { type: 'string' },
    flagged: { type: 'boolean' },
    rescore: { type: 'boolean' },
    fit: { type: 'boolean' },
    silent: { type: 'boolean' },
    'set-status': { type: 'boolean' },
    'min-score': { type: 'string' },
    from: { type: 'string' },
    alive: { type: 'boolean' },
    sort: { type: 'string' },
    table: { type: 'boolean' },
    url: { type: 'string' },
    sheet: { type: 'boolean' },
    save: { type: 'boolean' },
    direct: { type: 'boolean' },
    ai: { type: 'string' },
    model: { type: 'string' },
    compare: { type: 'boolean' },
    partial: { type: 'boolean' },
    tailor: { type: 'boolean' },
  },
});
for (const [name, allowed] of [['lane', LANES], ['verdict', VERDICTS], ['status', STATUSES]] as const) {
  const v = opts[name];
  if (v !== undefined && !allowed.includes(v)) fail(`--${name} must be one of ${allowed.join('|')}`);
}
if (opts.sort !== undefined && !Object.hasOwn(ORDER, opts.sort)) fail(`--sort must be one of ${Object.keys(ORDER).join('|')}`);

const db = openDb();
const now = () => new Date().toISOString();

/** SQL, 1 or 0 for a row of `jobs j`: its link leads to the application, so the owner need not find one. */
const DIRECT = `(coalesce(j.apply_url, '') != '' OR j.source NOT IN (${OWNER_LINK_SOURCES.map((s) => `'${s}'`).join(', ')}))`;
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

function readConfig(): Config {
  const configPath = join(ROOT, 'config.json');
  if (!existsSync(configPath)) fail('config.json is missing: run /profile, or copy config.example.json to config.json and fill it in');
  return JSON.parse(readFileSync(configPath, 'utf8')) as Config;
}

async function fetchAll(): Promise<void> {
  const config = readConfig();
  const lastRun = db.prepare('SELECT last_run FROM fetch_log WHERE source_key = ?');
  const tasks = sourceTasks(config, db).filter((t) => !opts.only || t.key === opts.only || t.key.startsWith(`${opts.only}:`));
  if (!tasks.length) fail(`No source matches "${opts.only}"`);

  let added = 0;
  const read = new Set<string>();
  await mapLimit(tasks, 6, async (t) => {
    if (refusedHosts.has(t.host)) {
      console.log(`${t.key}: skipped, ${t.host} answered 403 in the last ${REFUSED_HOURS} h`);
      return;
    }
    const last = lastRun.get(t.key) as { last_run: string } | undefined;
    if (!opts.force && last && Date.now() - Date.parse(last.last_run) < t.minHours * 3_600_000) {
      console.log(`${t.key}: skipped, asked less than its interval ago (--force to override)`);
      return;
    }
    // Before the first request, so a second fetch meanwhile, or one after this run is stopped, does not ask again.
    logFetch(db, t.key, now());
    try {
      // Stored source by source: LinkedIn takes minutes, and a run stopped meanwhile keeps what the others brought.
      const jobs = await t.run();
      added += storeJobs(db, config, t.key, jobs, now());
      read.add(t.key);
    } catch (e) {
      const refused = e instanceof Error && e.cause === 403;
      // A refusal (a bot check, say) must not be pushed: only another failure takes the interval back.
      if (!refused) logFetch(db, t.key, last?.last_run ?? new Date(0).toISOString());
      console.log(`${t.key}: ERROR ${e instanceof Error ? e.message : e}${refused ? `; refused, not asked again for ${REFUSED_HOURS} h` : ''}`);
    }
    logRefusals();
  });
  const removed = removeDropped(db, config, (id) => existsSync(outFolder(id)), read);
  await completeRecruiteeLinks();
  logRefusals();
  reportPending(added, removed);
  cleanTemp();
}

const TEMP_DAYS = 30;

/** Deletes the files commands and agents left in data/tmp long ago: postings, forms and the CV as text. A folder there is the owner's own. */
function cleanTemp(): void {
  const tmp = join(ROOT, 'data', 'tmp');
  for (const name of readdirSync(tmp)) {
    const file = statSync(join(tmp, name), { throwIfNoEntry: false });
    if (file?.isFile() && Date.now() - file.mtimeMs > TEMP_DAYS * 86_400_000) rmSync(join(tmp, name), { force: true });
  }
}

/**
 * freehire knows a Recruitee offer by its id, but the offer's page goes by a slug that only Recruitee's careers API gives: one
 * request per new posting. A link that could not be completed (a closed offer, say) is tried again at the next fetch.
 */
async function completeRecruiteeLinks(): Promise<void> {
  const rows = db
    .prepare(`SELECT id, apply_url FROM jobs WHERE status IN ('new', 'evaluated', 'saved') AND apply_url LIKE 'https://%.recruitee.com/o/%'`)
    .all() as unknown as { id: string; apply_url: string }[];
  const setUrl = db.prepare('UPDATE jobs SET apply_url = ? WHERE id = ?');
  await mapLimit(rows.filter((r) => /\/o\/\d+$/.test(r.apply_url)), 4, async (r) => {
    const read = await fetchRecruiteeQuestions(r.apply_url).catch(() => null);
    if (read) setUrl.run(read.formUrl.replace(/\/c\/new$/, ''), r.id);
  });
}

/** The postings waiting for triage, counted per lane, the flagged ones listed first, after `fetch` or `websearch-save`. */
function reportPending(added: number, removed: string): void {
  const lanes = db
    .prepare(`SELECT j.lane_hint AS lane, COUNT(*) AS n, SUM(${DIRECT}) AS direct FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
      WHERE e.job_id IS NULL AND j.status = 'new' GROUP BY j.lane_hint ORDER BY j.lane_hint`)
    .all() as unknown as { lane: string; n: number; direct: number }[];
  const n = lanes.reduce((sum, l) => sum + l.n, 0);
  const direct = lanes.reduce((sum, l) => sum + l.direct, 0);
  const perLane = lanes.length ? ` (${lanes.map((l) => `${l.lane} ${l.n}`).join(', ')})` : '';
  const flagged = db
    .prepare(`SELECT j.id, j.company, j.title, j.flags FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
      WHERE e.job_id IS NULL AND j.status = 'new' AND j.flags != '' ORDER BY j.first_seen DESC`)
    .all() as unknown as { id: string; company: string; title: string; flags: string }[];
  if (flagged.length) {
    console.log(`\nFLAGGED, left out of triage until the owner allows it (pending --flagged): ${flagged.length}`);
    for (const f of flagged) console.log(`  ${f.id} ${f.company} - ${f.title}: ${f.flags}`);
  }
  console.log(`\n${added} new postings; ${n} waiting for triage${perLane}, ${direct} of them with a direct link${flagged.length ? `, ${flagged.length} flagged` : ''}.${removed}`);
}

/** Deletes an agent's file in data/tmp once it is saved: an agent that writes nothing the next time must not have it saved again. */
function deleteTemp(file: string): void {
  if (dirname(resolve(file)) === join(ROOT, 'data', 'tmp')) rmSync(file);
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
  const added = storeJobs(db, config, 'websearch', jobs, now());
  deleteTemp(file);
  reportPending(added, '');
}

/**
 * Prints JSON, or writes it to `file` (--out by default) and prints one line, so a subagent can read it without it passing
 * through the caller.
 */
function emit(data: unknown, note: string, file = opts.out): void {
  const json = JSON.stringify(data, null, 2);
  if (file) {
    writeFileSync(file, json);
    if (note) console.log(`${note} -> ${file}`);
  } else {
    console.log(json);
  }
}

/** Postings as triage reads them, long descriptions shortened to --chars. */
function triageRows(rest: string, ...params: (string | number | null)[]): Posting[] {
  const rows = db
    .prepare(`SELECT j.id, j.company, j.title, j.location, j.lane_hint AS laneHint, j.salary, j.posted_at AS postedAt, j.url, j.description
      FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id ${rest}`)
    .all(...params) as Posting[];
  for (const r of rows) r.description = excerpt(String(r.description), int(opts.chars, 3500));
  return rows;
}

/** SQL: open postings scored before the profile or the preferences last changed. An evaluation saved since then takes its posting off the list. */
function outdatedScore(): string {
  const changed = ['profile/profile.md', 'tercihler.md'].map((f) => statSync(join(ROOT, f), { throwIfNoEntry: false })?.mtimeMs ?? 0);
  return `j.status IN ('evaluated', 'saved') AND e.evaluated_at < '${new Date(Math.max(...changed)).toISOString()}'`;
}

/** SQL: what `pending` and `triage` take. A triage never replaces a detailed check, so --rescore leaves those out. */
function waitingWhere(): string {
  const which = opts.rescore ? `${outdatedScore()} AND e.kind IS NOT 'check'` : `e.job_id IS NULL AND j.status = 'new'`;
  return `${which} AND (?1 IS NULL OR j.lane_hint = ?1) AND (?2 OR j.flags = '')`;
}

/**
 * Untriaged postings, best first (with --rescore, by the old score, after the flagged ones the owner allowed, so a limit does not cut those off). A direct link counts like one keyword in the title: the owner can apply to those without looking
 * for the form. Fresh ones go first too (`FRESH_POINTS`), so a round's limit is not spent on postings that are nearly filled.
 */
function waitingRows(limit: number, offset: number): Posting[] {
  return triageRows(
    `WHERE ${waitingWhere()} ORDER BY ${opts.rescore ? "(j.flags != '') DESC, e.score DESC, " : ''}j.relevance + 3 * ${DIRECT} + ${FRESH_POINTS} DESC, j.first_seen DESC LIMIT ?3 OFFSET ?4`,
    opts.lane ?? null,
    opts.flagged ? 1 : 0,
    limit,
    offset,
  );
}

function pending(): void {
  const limit = int(opts.limit, 10);
  const offset = int(opts.offset, 0);
  const batches = int(opts.batches, 1);
  if (batches < 1) fail('--batches must be 1 or more');
  if (batches > 1 && !opts.out?.includes('{n}')) fail('--batches needs --out with {n} in the file name, e.g. --out data/tmp/batch-{n}.json');
  let total = 0;
  for (let n = 1; n <= batches; n++) {
    const rows = waitingRows(limit, offset + (n - 1) * limit);
    // Several batches: an empty one ends the run and gets no file, so no agent is started for it.
    if (batches > 1 && !rows.length) break;
    emit(rows, `${rows.length} postings`, opts.out?.replaceAll('{n}', String(n)));
    total += rows.length;
  }
  if (batches > 1) console.log(`${total} postings in ${Math.ceil(total / limit)} batch file(s)`);
}

/** The posting id as a file or folder name: Windows paths cannot hold `:`. */
const fileId = (id: string): string => id.replaceAll(':', '_');

/** `show --fit`: the general CV's text and the owner's keywords, read once for all postings; null without a general CV. */
function generalCv(): { rel: string; text: string; keywords: string[] } | null {
  const file = join(resolve(opts.from ?? join(ROOT, 'out', 'general')), 'cv.md');
  if (!existsSync(file)) return null;
  return { rel: relative(ROOT, file).replaceAll('\\', '/'), text: readFileSync(file, 'utf8'), keywords: readConfig().keywords ?? [] };
}

/** `quiet`, for `prepare`: a line only for a posting with a flag or an address to apply at. */
function show(refs: string[], out = opts.out, quiet = false): void {
  if (refs.length > 1 && !out?.includes('{id}')) fail('Several postings need --out with {id} in the file name, e.g. --out data/tmp/apply-{id}.json');
  const cv = opts.fit ? generalCv() : null;
  for (const ref of refs) {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ? OR url = ?').get(ref, ref);
    if (!job) {
      if (refs.length === 1) fail(`No posting with id or URL ${ref}`);
      console.error(`No posting with id or URL ${ref}`);
      process.exitCode = 1;
      continue;
    }
    const evaluation = db.prepare('SELECT * FROM evaluations WHERE job_id = ?').get(String(job.id));
    if (evaluation) evaluation.requirements = JSON.parse(String(evaluation.requirements));
    const email = hiringEmail(String(job.description));
    let note = `${job.company} - ${job.title}${job.flags ? ` (FLAGGED: ${job.flags})` : ''}${email ? `; HIRING ADDRESS: ${email}` : ''}`;
    let cvFit: { cv: string; found: string[]; missing: string[] } | null | undefined;
    if (opts.fit) {
      cvFit = cv && { cv: cv.rel, ...keywordFit(String(job.description), cv.text, cv.keywords) };
      const n = cvFit ? cvFit.found.length + cvFit.missing.length : 0;
      note += !cvFit
        ? '; no general CV (run /cv)'
        : n
          ? `; general CV has ${cvFit.found.length}/${n} posting terms${cvFit.missing.length ? `, missing: ${cvFit.missing.join(', ')}` : ''}`
          : '; general CV: the posting names none of the keywords';
    }
    emit({ ...job, ...(email ? { hiringEmail: email } : {}), evaluation: evaluation ?? null, ...(opts.fit ? { cvFit } : {}) }, quiet && !job.flags && !email ? '' : refs.length > 1 ? `${job.id} ${note}` : note, out?.replaceAll('{id}', fileId(String(job.id))));
  }
}

/**
 * Each file in turn (src/evals.ts); a file that cannot be read or parsed is reported and the others are still saved. A file in
 * data/tmp is then deleted, rejected evaluations included. With --out, the saved postings are then written as `show --out` writes them,
 * so the next agent reads the new evaluation.
 */
function saveEvals(files: string[], check: boolean): void {
  const ts = now();
  const savedIds: string[] = [];
  for (const file of files) {
    let parsed: unknown;
    let batch: Set<string> | undefined;
    // /scan has the agent write evals-<x>.json for the postings of batch-<x>.json.
    const batchFile = file.replace(/evals-([^\\/]*)$/, 'batch-$1');
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (batchFile !== file && existsSync(batchFile)) batch = new Set((JSON.parse(readFileSync(batchFile, 'utf8')) as Posting[]).map((p) => p.id));
    } catch (e) {
      console.error(`${file}: not saved: ${e instanceof Error ? e.message : e}`);
      process.exitCode = 1;
      continue;
    }
    const { saved, ids, errors } = saveEvaluations(db, Array.isArray(parsed) ? parsed : [parsed], check, ts, batch);
    console.log(`${file}: ${saved} evaluation(s) saved.`);
    savedIds.push(...ids);
    if (errors.length) {
      console.error(`${file}: ${errors.length} rejected:\n${errors.join('\n')}`);
      process.exitCode = 1;
    }
    deleteTemp(file);
  }
  if (opts.out && savedIds.length) show(savedIds);
}

/** The platform and model for `triage` and `agent`: --ai and --model, else `ai` in config.json. */
function aiTarget(agentName: string): AiTarget {
  const settings = existsSync(join(ROOT, 'config.json')) ? readConfig().ai : undefined;
  return agentTarget(agentName, settings, { ai: opts.ai, model: opts.model });
}

type Score = { id: string; score: number; verdict: string };

/** `triage`: a whole triage run on another AI platform (src/ai.ts), with no agent app; with --compare, a test of that platform. */
async function triage(): Promise<void> {
  const target = aiTarget('job-triage');
  const local = target.baseUrl.startsWith('http:');
  const size = int(opts.limit, local ? 5 : 25);
  const rows = opts.compare
    ? triageRows(`WHERE e.kind = 'check' AND e.triage_score IS NOT NULL ORDER BY e.evaluated_at DESC LIMIT ?1`, size * int(opts.batches, 1000))
    : waitingRows(size * int(opts.batches, 4), 0);
  if (!rows.length) {
    console.log(opts.compare ? 'No triaged posting has a detailed check yet: run /check on a few first' : 'Nothing is waiting for triage');
    return;
  }
  const batches = Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => ({ n: i + 1, batch: rows.slice(i * size, (i + 1) * size) }));
  console.log(`${rows.length} postings in ${batches.length} batch(es) to ${target.model} at ${new URL(target.baseUrl).host}`);
  const scored = new Map<string, Score>();
  const accept = (evaluations: unknown[]) => {
    const items = evaluations as Score[];
    const problems = items.map(validate);
    const { ids, errors } = opts.compare
      ? { ids: items.filter((_, i) => !problems[i]).map((e) => e.id), errors: items.flatMap((e, i) => (problems[i] ? [`${e.id}: ${problems[i]}`] : [])) }
      : saveEvaluations(db, items, false, now());
    for (const e of items) if (ids.includes(e.id)) scored.set(e.id, e);
    return { ids, errors };
  };
  await mapLimit(batches, local ? 1 : 4, async ({ n, batch }) => {
    try {
      const { left, problems, tokensIn, tokensOut } = await scoreBatch(n, batch, target, accept);
      console.log(`batch ${n}: ${batch.length - left.length} of ${batch.length} scored, ${tokensIn} tokens in, ${tokensOut} out`);
      if (left.length) throw new Error(problems.join('\n'));
    } catch (e) {
      console.error(`batch ${n}: ${e instanceof Error ? e.message : e}`);
      process.exitCode = 1;
    }
  });
  if (!scored.size) return;
  if (opts.compare) {
    compareWithChecks(scored, target.model);
    return;
  }
  const verdicts = VERDICTS.map((v) => `${[...scored.values()].filter((e) => e.verdict === v).length} ${v}`).join(', ');
  const waiting = db
    .prepare(`SELECT COUNT(*) AS n FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id WHERE ${waitingWhere()}`)
    .get(opts.lane ?? null, opts.flagged ? 1 : 0);
  console.log(`\n${scored.size} scored: ${verdicts}; ${waiting?.n} still waiting${opts.lane ? ` in ${opts.lane}` : ''}. The best: node src/cli.ts list --days 1 --min 60 --table`);
}

/** How close a model comes to the detailed checks, next to the triage stored before each check. */
function compareWithChecks(scored: Map<string, Score>, model: string): void {
  const rows = (
    db
      .prepare(`SELECT job_id AS id, score, verdict, triage_score, triage_verdict FROM evaluations WHERE kind = 'check' AND triage_score IS NOT NULL`)
      .all() as (Score & { triage_score: number; triage_verdict: string })[]
  ).filter((r) => scored.has(r.id));
  const line = (name: string, of: (r: (typeof rows)[number]) => { score: number; verdict: string }) => {
    const same = rows.filter((r) => of(r).verdict === r.verdict).length;
    const off = rows.reduce((sum, r) => sum + Math.abs(of(r).score - r.score), 0) / rows.length;
    return `  ${name}: same verdict on ${same} of ${rows.length}, score ${off.toFixed(1)} points off on average`;
  };
  console.log('\nAgainst the detailed checks (nothing saved):');
  console.log(line('stored triage', (r) => ({ score: r.triage_score, verdict: r.triage_verdict })));
  console.log(line(model, (r) => scored.get(r.id) as Score));
}

/** `agent`: one agent on another AI platform, for an agent app that cannot start subagents. Only its reply goes to stdout. */
async function agent(name: string, prompt: string): Promise<void> {
  const target = aiTarget(name);
  const { reply, files, problems, tokensIn, tokensOut } = await runAgent(name, prompt, target);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(ROOT, file)), { recursive: true });
    writeFileSync(join(ROOT, file), text);
  }
  if (reply) console.log(reply);
  console.error([`${target.model}: ${tokensIn} tokens in, ${tokensOut} out`, ...Object.keys(files).map((f) => `wrote ${f}`), ...problems].join('\n'));
  if (problems.length) process.exitCode = 1;
}

/** Marks each row whose company the owner has applied to before, whatever name a board gives it. */
function markAppliedBefore(rows: ListRow[]): void {
  const sent = db.prepare("SELECT id, company, applied_at FROM jobs WHERE status IN ('applied', 'interview', 'offer', 'rejected')").all() as unknown as { id: string; company: string; applied_at: string | null }[];
  for (const r of rows) {
    const same = sent.filter((s) => s.id !== r.id && sameCompany(s.company, r.company));
    if (same.length) r.applied_before = { times: same.length, last: same.map((s) => (s.applied_at ? localDate(new Date(s.applied_at)) : '')).sort().at(-1) || null };
  }
}

async function list(): Promise<void> {
  if (opts.alive && opts.json) fail('--alive prints the postings that closed, so it does not go with --json');
  const since = opts.days ? new Date(Date.now() - int(opts.days, 0) * 86_400_000).toISOString() : '';
  // Newest posting first by default, since most hiring happens in a posting's first weeks (src/list.ts); the owner may prefer score.
  const configured = existsSync(join(ROOT, 'config.json')) ? readConfig().application?.listSort : undefined;
  const sort = opts.sort ?? (configured && Object.hasOwn(ORDER, configured) ? configured : 'newest');
  const order = ORDER[sort as keyof typeof ORDER];
  const query = db
    .prepare(`SELECT j.id, j.source, j.company, j.title, j.last_seen, coalesce(nullif(j.apply_url, ''), j.url) AS url, ${DIRECT} AS direct, j.apply_questions,
        j.status, e.lane, e.score, e.remote, e.verdict, e.summary, COALESCE(j.posted_at, j.first_seen) AS posted, ${AGE_DAYS} AS age_days
      FROM jobs j JOIN evaluations e ON e.job_id = j.id
      WHERE (?1 IS NULL OR e.lane = ?1) AND e.score >= ?2 AND (?3 IS NULL OR e.verdict = ?3)
        AND (?4 IS NULL OR j.status = ?4) AND e.evaluated_at >= ?5
      ORDER BY ${order}`);
  const read = () => {
    const all = query.all(opts.lane ?? null, int(opts.min, 0), opts.verdict ?? null, opts.status ?? null, since) as unknown as ListRow[];
    const matching = opts.direct ? all.filter((r) => r.direct) : all;
    return { all, matching, rows: matching.slice(0, int(opts.limit, 30)) };
  };
  let { all, matching, rows } = read();
  // One request per posting shown that its source's last fetch did not see, or none of the last day did; the ones that move up when it is closed are asked too.
  const asked = new Set<string>();
  const fetched = new Map((db.prepare('SELECT source_key, last_run FROM fetch_log').all() as { source_key: string; last_run: string }[]).map((f) => [f.source_key, f.last_run]));
  // A watched board is logged as "<source>:<board>", the start of its postings' ids.
  const lastFetch = (r: ListRow) => fetched.get(r.source) ?? fetched.get(r.id.split(':', 2).join(':')) ?? '';
  while (opts.alive) {
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
    const unseen = rows.filter((r) => !asked.has(r.id) && (r.last_seen < dayAgo || r.last_seen < lastFetch(r)) && ['new', 'evaluated', 'saved'].includes(r.status)).map((r) => r.id);
    if (!unseen.length) break;
    for (const id of unseen) asked.add(id);
    await alive(unseen, true);
    ({ all, matching, rows } = read());
  }
  if (asked.size) console.log('');
  markAppliedBefore(rows);
  if (opts.json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  const more = [
    matching.length > rows.length && `${matching.length - rows.length} more match`,
    all.length > matching.length && `${all.length - matching.length} without a direct link (list without --direct)`,
  ].filter(Boolean);
  if (!rows.length) {
    console.log(`No evaluated postings match.${more.length ? ` ${more.join('; ')}.` : ''}`);
    return;
  }
  if (opts.table) {
    console.log(`${listTable(rows)}${more.length ? `\n\n${more.join('; ')}.` : ''}`);
    return;
  }
  for (const r of rows) {
    console.log(`${String(r.score).padStart(3)} ${r.verdict.padEnd(5)} ${r.lane.padEnd(8)} ${r.remote.padEnd(13)} ${`${r.age_days}d`.padStart(4)} ${r.company} - ${r.title}`);
    console.log(`    ${r.summary}`);
    console.log(`    ${r.url}  [${r.id}] ${r.status}`);
  }
}

function setStatus(ids: string[], status: string, why = opts.note): void {
  if (!STATUSES.includes(status)) fail(`Status must be one of ${STATUSES.join('|')}`);
  const note = why ? `${localDate()} ${status}: ${why}\n` : '';
  // The first time a posting is marked applied is kept: `outcome --silent` counts from it.
  const update = db.prepare(`UPDATE jobs SET status = ?1, notes = notes || ?2,
      applied_at = CASE WHEN ?1 = 'applied' THEN coalesce(applied_at, ?3) ELSE applied_at END WHERE id = ?4`);
  for (const id of ids) {
    if (!update.run(status, note, now(), id).changes) {
      console.error(`No posting with id ${id}`);
      process.exitCode = 1;
      continue;
    }
    console.log(`${id} -> ${status}`);
  }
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
  const date = dated ? (args[2] as string) : localDate();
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
  console.log(`${job.company} - ${job.title}: status ${job.status}${job.applied_at ? `, marked applied ${localDate(new Date(job.applied_at))}` : ''}`);
  if (!rows.length) console.log('No events recorded.');
  for (const r of rows) console.log(`  ${r.date} ${r.kind.padEnd(13)} ${r.notes}`.trimEnd());
}

function silent(daysArg: string | undefined): void {
  const days = int(daysArg, SILENT_DAYS);
  if (days < 0) fail('Days must be 0 or more');
  const rows = silentApplications(db, days, localDate());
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
  const { flags, linkHosts } = checkMail(mailParts(files, texts));
  console.log(
    flags.length
      ? `mail-check: ${flags.length} flag${flags.length === 1 ? '' : 's'}\n${flags.map((f) => `  - ${f}`).join('\n')}`
      : 'mail-check: nothing hidden, no invisible characters, no lines addressed to an AI, no misleading links.',
  );
  if (linkHosts.length) console.log(`Links go to: ${linkHosts.join(', ')}`);
  console.log(`Deleted: ${files.join(', ')}`);
}

// Pages whose 404 does not mean closed: a Lever board hosted in the EU (its own host), a Recruitee offer still linked by its id.
// Workday answers 429 to every request of this tool.
const UNSURE_PAGE = /^https:\/\/(?:jobs\.lever\.co|[^/]+\.myworkdayjobs\.com)\/|\.recruitee\.com\/o\/\d+$/;

// For the whole command: `list --alive` calls `alive` more than once, and a refusal and kariyer.net's pause hold across the calls.
const ask = statusAsker();
let kariyerAsked = false;

// A host that answered 403 to any command in the last REFUSED_HOURS is not asked by this one (`request` in src/http.ts).
const REFUSED_HOURS = 12;
const savedRefusals = new Set(
  (db.prepare("SELECT substr(source_key, 9) AS host FROM fetch_log WHERE source_key LIKE 'refused:%' AND last_run > ?").all(new Date(Date.now() - REFUSED_HOURS * 3_600_000).toISOString()) as { host: string }[]).map((r) => r.host),
);
for (const host of savedRefusals) refusedHosts.add(host);

/** Keeps the hosts that have answered 403 since the last call, in fetch_log as "refused:<host>". One saved before keeps its time: this run did not ask it. */
function logRefusals(): void {
  for (const host of refusedHosts.difference(savedRefusals)) {
    logFetch(db, `refused:${host}`, now());
    savedRefusals.add(host);
  }
}

/** One request per posting, and one to its employer's page when that is known; with several, each line starts with the posting's id. `quiet` leaves out the open ones and those of a source without a check. */
async function alive(refs: string[], quiet = false): Promise<string[]> {
  // Whose site gave a response, a refusal or a bot check included.
  const answered: string[] = [];
  for (const ref of refs) {
    const job = db.prepare('SELECT id, source, url, apply_url, status FROM jobs WHERE id = ? OR url = ?').get(ref, ref) as
      | { id: string; source: string; url: string; apply_url: string | null; status: string }
      | undefined;
    if (!job) {
      if (refs.length === 1) fail(`No posting with id or URL ${ref}`);
      console.error(`No posting with id or URL ${ref}`);
      process.exitCode = 1;
      continue;
    }
    const prefix = refs.length > 1 ? `${job.id}: ` : '';
    const request = aliveRequest(job);
    if (!request) {
      if (!quiet) console.log(`${prefix}unknown: no closed check for ${job.source}`);
      continue;
    }
    let result: Alive;
    try {
      // kariyer.net's bot check counts requests: the same pause as in `fetch`.
      if (job.source === 'kariyer') {
        if (kariyerAsked) await sleep(PAUSE_MS);
        kariyerAsked = true;
      }
      const { status, body } = await ask(request.url, request.accept);
      result = judgeAlive(job, status, body);
      // freehire learns of a closed posting late: 6 of 54 employer pages opened on 2026-12-17 were already gone.
      if (result.state === 'open' && job.apply_url && !UNSURE_PAGE.test(job.apply_url)) {
        const board = boardJob(job.apply_url);
        const there = (board && aliveRequest(board)) ?? { url: job.apply_url, accept: 'text/html' };
        const page = await ask(there.url, there.accept);
        const onBoard: Alive | null = board ? judgeAlive(board, page.status, page.body) : null;
        if (onBoard?.state === 'closed') result = onBoard;
        else if (!board && (page.status === 404 || page.status === 410)) result = { state: 'closed', reason: `HTTP ${page.status} from the employer's page` };
      }
      answered.push(job.id);
    } catch (e) {
      result = { state: 'unknown', reason: e instanceof Error ? e.message : String(e) };
    }
    logRefusals();
    // An application keeps its status; only a posting the owner has not acted on becomes closed.
    let marked = '';
    if (result.state === 'closed' && ['new', 'evaluated', 'saved'].includes(job.status)) {
      db.prepare(`UPDATE jobs SET status = 'closed', notes = notes || ? WHERE id = ?`).run(`${localDate()} closed: ${result.reason}\n`, job.id);
      marked = `; ${job.id} -> closed`;
    } else if (result.state === 'closed') {
      marked = `; status ${job.status} kept`;
    }
    if (!quiet || result.state !== 'open') console.log(`${quiet ? `${job.id}: ` : prefix}${result.state}: ${result.reason}${marked}`);
  }
  return answered;
}

function stats(): void {
  const q = (sql: string) => db.prepare(sql).all();
  // Why the owner passed on postings the scoring recommended: the last `status ... skipped --note "<reason>"`, up to a colon.
  const skipReasons: Record<string, number> = {};
  for (const { notes } of q(`SELECT j.notes FROM jobs j JOIN evaluations e ON e.job_id = j.id WHERE j.status = 'skipped' AND e.score >= 70`) as { notes: string }[]) {
    const why = [...notes.matchAll(/^\S+ skipped: ([^:\n]+)/gm)].at(-1)?.[1]?.trim().toLowerCase() ?? 'not recorded';
    skipReasons[why] = (skipReasons[why] ?? 0) + 1;
  }
  const outdated = q(`SELECT j.id, j.flags, e.kind, e.score FROM jobs j JOIN evaluations e ON e.job_id = j.id WHERE ${outdatedScore()} ORDER BY e.score DESC`) as { id: string; flags: string; kind: string | null; score: number }[];
  const triaged = outdated.filter((r) => r.kind !== 'check' && !r.flags);
  console.log(
    JSON.stringify(
      {
        bySource: q('SELECT source, COUNT(*) AS n FROM jobs GROUP BY source ORDER BY n DESC'),
        byStatus: q('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status ORDER BY n DESC'),
        pendingByLane: q(`SELECT j.lane_hint AS lane, COUNT(*) AS n FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
          WHERE e.job_id IS NULL AND j.status = 'new' GROUP BY j.lane_hint`),
        verdictsByLane: q('SELECT lane, verdict, COUNT(*) AS n FROM evaluations GROUP BY lane, verdict ORDER BY lane, verdict'),
        // Detailed checks of triaged postings: how often the check changed the verdict, and by how much the score.
        triageVsCheck: db
          .prepare(`SELECT COUNT(*) AS checked, COALESCE(SUM(verdict != triage_verdict), 0) AS verdictChanged,
            ROUND(AVG(ABS(score - triage_score)), 1) AS meanScoreChange
            FROM evaluations WHERE kind = 'check' AND triage_score IS NOT NULL`)
          .get(),
        skipReasons,
        // Open postings scored before the profile or the preferences changed: `pending --rescore` gives the triaged ones, and with --flagged the flagged ones too.
        rescorable: {
          triaged: triaged.length,
          goodFit: triaged.filter((r) => r.score >= GOOD_FIT_SCORE).length,
          flagged: outdated.filter((r) => r.kind !== 'check' && r.flags).length,
          checked: outdated.filter((r) => r.kind === 'check').map((r) => r.id),
        },
      },
      null,
      2,
    ),
  );
}

function report(): void {
  const file = resolve(opts.out ?? join(ROOT, 'out', 'dashboard.html'));
  mkdirSync(join(file, '..'), { recursive: true });
  // The general CVs of today (out/general, out/general-<focus>), to tell a copy of one from a tailored CV.
  const out = join(ROOT, 'out');
  const generals = (existsSync(out) ? readdirSync(out) : [])
    .filter((d) => /^general(-|$)/.test(d) && existsSync(join(out, d, 'cv.md')))
    .map((d) => readFileSync(join(out, d, 'cv.md'), 'utf8'));
  const data = reportData(db, (id) => cvKind(outFolder(id), generals));
  writeFileSync(file, renderDashboard(data, localDate()));
  console.log(`Wrote ${file}\n${replyVerdict(data.replies)}`);
}

function upskill(): void {
  const minScore = int(opts['min-score'], GOOD_FIT_SCORE);
  const rows = evalRows(db);
  const status = opts.partial ? 'partial' : 'missing';
  const gaps = rankGaps(rows, minScore, status);
  const good = rows.filter((r) => r.score >= minScore).length;
  const lines = [`${rows.length} evaluation(s), ${good} good fit (score >= ${minScore}), ${gaps.length} distinct ${status} requirement(s).`];
  if (gaps.length) lines.push('good critical total  requirement');
  for (const g of gaps.slice(0, int(opts.limit, 30))) {
    lines.push(`${String(g.good).padStart(4)} ${String(g.critical).padStart(8)} ${String(g.total).padStart(5)}  ${g.req}`);
  }
  if (!opts.out) return console.log(lines.join('\n'));
  const out = resolve(opts.out);
  mkdirSync(join(out, '..'), { recursive: true });
  writeFileSync(out, `${lines.join('\n')}\n`);
  console.log(`${lines[0]} Wrote ${out}`);
}

/** Folder for a stored posting: `out/<id>/`, with `:` replaced (Windows paths cannot hold it). */
function outFolder(id: string): string {
  return join(ROOT, 'out', fileId(id));
}

/** Each posting in turn; one whose form cannot be read is reported and the others are still read. `quiet`, for `prepare`, leaves out what it says itself: which forms nobody can read in code. */
async function form(ids: string[], out = opts.out, link = opts.url, quiet = false): Promise<void> {
  if (ids.length > 1 && !out?.includes('{id}')) fail('Several postings need --out with {id} in the file name, e.g. --out data/tmp/apply-form-{id}.json');
  if (ids.length > 1 && link) fail('--url names the form of one posting only');
  if (link !== undefined && !(/^https?:\/\//i.test(link) && URL.canParse(link))) fail(`--url needs the whole link, with https://, not "${link}"`);
  for (const id of ids) {
    const job = db.prepare('SELECT id, source, company, title, url, apply_url FROM jobs WHERE id = ?').get(id) as
      | { id: string; source: string; company: string; title: string; url: string; apply_url: string | null }
      | undefined;
    if (!job) {
      if (ids.length === 1) fail(`No posting with id ${id}`);
      console.error(`No posting with id ${id}`);
      process.exitCode = 1;
      continue;
    }
    const prefix = ids.length > 1 || quiet ? `${job.id}: ` : '';
    // The owner's link is kept, so nobody asks for it twice; but not on a Himalayas posting, whose terms want its own link shown.
    if (link && job.source !== 'himalayas') db.prepare('UPDATE jobs SET apply_url = ? WHERE id = ?').run(link, job.id);
    // The form of another link is not this one's. A form read in the browser is saved under its own page's URL, not the link's.
    const sameForm = () => link === job.apply_url || [link, link && formPage(link)].includes(savedFormUrl(job.id));
    for (let old = formFile(job.id); link && old && !sameForm(); old = formFile(job.id)) rmSync(old);
    const url = link ?? (job.apply_url || job.url);
    const [, token, jobId] = job.id.split(':');
    const host = formHost(url);
    if (!link && !job.apply_url && OWNER_LINK_SOURCES.includes(job.source)) {
      if (!quiet) console.log(`${prefix}Owner link: ${job.source}'s apply needs a sign-in; ask the owner for the application link, or whether it is quick apply: ${job.url}`);
      continue;
    }
    let read: { from: string; formUrl: string; questions: Awaited<ReturnType<typeof fetchGreenhouseQuestions>> };
    try {
      if (job.source === 'greenhouse' && token && jobId && !link) {
        read = { from: 'Greenhouse Job Board API', formUrl: job.url, questions: await fetchGreenhouseQuestions(token, jobId) };
      } else if (host === 'greenhouse') {
        const [board, , posting] = new URL(url).pathname.split('/').filter(Boolean) as [string, string, string];
        read = { from: 'Greenhouse Job Board API', formUrl: url, questions: await fetchGreenhouseQuestions(board, posting) };
      } else if (host === 'lever') {
        read = { from: 'Lever apply page', ...(await fetchLeverQuestions(url)) };
      } else if (host === 'recruitee') {
        read = { from: 'Recruitee careers API', ...(await fetchRecruiteeQuestions(url)) };
      } else {
        if (!quiet) console.log(`${prefix}No form API; read the form in the browser: ${formPage(url)}`);
        continue;
      }
    } catch (e) {
      logRefusals();
      console.log(`${prefix}${e instanceof Error ? e.message : e}; read the form in the browser: ${formPage(url)}`);
      continue;
    }
    const { from, formUrl, questions } = read;
    const video = videoQuestion(questions);
    const permit = permitQuestion(questions);
    const open = openQuestions(questions).map((q) => `"${q.label.length > 80 ? `${q.label.slice(0, 77)}...` : q.label}"${q.required ? '' : ' (optional)'}`);
    emit(
      { id: job.id, company: job.company, title: job.title, url: job.url, formUrl, from, questions },
      `${prefix}${job.company} - ${job.title}: ${questions.length} questions (${from}), ${permit ? `NEEDS A PERMIT ABROAD: "${permit.label}", ` : ''}${video ? `ASKS FOR A VIDEO: "${video.label}", ` : ''}${open.length ? `to answer: ${open.join('; ')}` : 'only the usual fields'}`,
      out?.replaceAll('{id}', fileId(job.id)),
    );
  }
}

/** `use-general`: an application sent with the general CV (/cv) instead of a tailored one gets a copy of it and its ready answers. */
function useGeneral(ids: string[], quiet = false): void {
  const from = resolve(opts.from ?? join(ROOT, 'out', 'general'));
  const source = join(from, 'cv.md');
  const answers = join(from, 'answers.md');
  if (!existsSync(source)) fail(`No general CV at ${relative(ROOT, source)}: run /cv first`);
  if (!existsSync(answers)) console.log(`No ${relative(ROOT, answers).replaceAll('\\', '/')} with ready answers for forms: /cv answers writes it once`);
  for (const id of ids) {
    if (!db.prepare('SELECT 1 FROM jobs WHERE id = ?').get(id)) {
      console.error(`No posting with id ${id}`);
      process.exitCode = 1;
      continue;
    }
    const folder = outFolder(id);
    const target = join(folder, 'cv.md');
    if (existsSync(target) && !opts.force) {
      // `prepare` runs twice when a form is read in the browser: its own copy is nobody's edit.
      const same = readFileSync(target, 'utf8') === readFileSync(source, 'utf8');
      if (same && existsSync(answers) && !existsSync(join(folder, 'answers.md'))) copyFileSync(answers, join(folder, 'answers.md'));
      if (!same || !quiet) console.log(`${id}: ${relative(ROOT, target).replaceAll('\\', '/')} ${same ? 'is already the general CV' : 'already there, kept (--force to replace it)'}`);
      continue;
    }
    mkdirSync(folder, { recursive: true });
    // Written, not copied: a copy keeps the old date, and a PDF of the CV it replaces would look newer (outdated in src/pdf.ts).
    writeFileSync(target, readFileSync(source));
    if (existsSync(answers)) copyFileSync(answers, join(folder, 'answers.md'));
    // Its checks are for the tailored CV just replaced, and `cvKind` would still call the folder tailored.
    if (opts.force) rmSync(join(folder, 'notes.md'), { force: true });
    if (!quiet) console.log(`${id}: general CV -> ${relative(ROOT, target).replaceAll('\\', '/')}`);
  }
}

/**
 * `prepare`: everything between the owner's pick and the answers that needs no model. Run again once the forms it names are
 * saved: a form file of the last day is not read again.
 */
async function prepare(refs: string[]): Promise<void> {
  const links = new Map(refs.map((ref) => {
    const [, id = ref, link] = /^(.+?)=(https?:\/\/.+)$/i.exec(ref) ?? [];
    return [id, link];
  }));
  const ids = [...links.keys()];
  const find = db.prepare('SELECT id, source, url, apply_url, status, flags, description FROM jobs WHERE id = ?');
  const read = (id: string) => find.get(id) as { id: string; source: string; url: string; apply_url: string | null; status: string; flags: string; description: string } | undefined;
  const unknown = ids.filter((id) => !read(id));
  if (unknown.length) fail(`No posting with id ${unknown.join(', ')}`);
  // Run again within the hour, it asks no site that responded a second time: kariyer.net's bot check counts requests.
  const checked = (id: string) => join(ROOT, 'data', 'tmp', `alive-${fileId(id)}`);
  const due = ids.filter((id) => !existsSync(checked(id)) || Date.now() - statSync(checked(id)).mtimeMs > 3_600_000);
  const answered = await alive(due, true);
  mkdirSync(join(ROOT, 'data', 'tmp'), { recursive: true });
  for (const id of answered) writeFileSync(checked(id), '');
  const open = ids.filter((id) => read(id)?.status !== 'closed');
  if (open.length) show(open, 'data/tmp/apply-{id}.json', true);
  // A form may have changed since yesterday; the company address found for a kariyer.net posting (a file without a form's URL) has not.
  const savedForm = (id: string) => {
    const file = formFile(id);
    return file && ((id.startsWith('kariyer:') && !savedFormUrl(id)) || Date.now() - statSync(file).mtimeMs <= 86_400_000) ? file : undefined;
  };
  for (const id of open) {
    if (links.get(id) || !savedForm(id)) await form([id], 'data/tmp/apply-form-{id}.json', links.get(id), true);
  }
  const config = readConfig();
  const steps = ids.map((id) => {
    const job = read(id) as NonNullable<ReturnType<typeof read>>;
    // An old form file still knows the link pasted for a Himalayas posting.
    const link = links.get(id) ?? (job.apply_url || savedFormUrl(id));
    const saved = savedForm(id);
    const text = saved && readFileSync(saved, 'utf8');
    const formRead: FormRead = !text
      ? link ? 'unread' : job.source === 'kariyer' ? 'company' : OWNER_LINK_SOURCES.includes(job.source) ? 'owner link' : 'unread'
      : saved.endsWith('.json') ? { questions: JSON.parse(text).questions } : { text };
    const formMd = join(outFolder(id), 'form.md');
    const answersFor = existsSync(formMd) ? formAnswers(readFileSync(formMd, 'utf8'), {}).url : undefined;
    const formUrl = savedFormUrl(id);
    const answers = !existsSync(formMd) ? 'none' : answersFor && formUrl && pageKey(answersFor) !== pageKey(formUrl) ? 'another form' : 'this form';
    const next = nextStep(
      { answers, emailWritten: existsSync(join(outFolder(id), 'email.md')), flagged: job.flags !== '' && !opts.flagged, closed: job.status === 'closed', form: formRead, hiringEmail: !!hiringEmail(job.description) },
      { skipVideo: config.application?.skipVideoForms, skipPermit: config.skipForeignPermits, tailor: opts.tailor },
    );
    const file = relative(ROOT, saved ?? join(ROOT, 'data', 'tmp', `apply-form-${fileId(id)}.txt`)).replaceAll('\\', '/');
    return { id, fid: fileId(id), status: job.status, page: formPage(link || job.url), formFile: file, ...next };
  });
  // An application already sent keeps its status.
  for (const s of steps) if ((s.out === 'video' || s.out === 'permit') && ['new', 'evaluated', 'saved'].includes(s.status)) setStatus([s.id], 'skipped', s.out);
  const going = steps.filter((s) => !s.out);
  if (going.length && !opts.tailor) useGeneral(going.map((s) => s.id), true);

  const section = (title: string, rows: typeof steps, line: (s: (typeof steps)[number]) => string) => {
    if (rows.length) console.log(`\n${title}\n${rows.map((s) => `  ${line(s)}`).join('\n')}`);
  };
  const at = (step: string) => going.filter((s) => s.step === step);
  section('OUT OF THE ROUND', steps.filter((s) => s.out), (s) => `${s.id}: ${s.out}`);
  section(`READ IN THE BROWSER, save each as named (the form's URL first, then its questions; "${USUAL_FIELDS}" when it asks no more), then run prepare again with the ids only`, at('browser'), (s) => `${s.page} -> ${s.formFile}`);
  section('NEEDS THE OWNER\'S LINK (prepare "<id>=<link>"), or is quick apply and ready', at('owner link'), (s) => `${s.id}: ${s.page}`);
  section('COMPANY ADDRESS: one company-contact agent each, then run prepare again', at('company'), (s) => `Posting: data/tmp/apply-${s.fid}.json. Output: ${s.formFile}.`);
  section('FLAGGED: no agent before the owner has seen the flag and said yes (then --flagged)', at('yes to the flag'), (s) => s.id);
  section('LOOK: may ask for a video or a permit abroad', going.filter((s) => s.look.length), (s) => `${s.id}: ${s.look.join(' | ')}`);
  section('ALREADY ANSWERED, kept (delete its form.md and email.md to have them written again)', at('answered'), (s) => `out/${s.fid}`);
  section('ANSWERS FOR ANOTHER FORM: ask the owner, and after a yes delete the file and run prepare again', at('another form'), (s) => `out/${s.fid}/form.md, now ${s.page}`);
  section('READY, nothing to write', at('ready'), (s) => s.id);
  if (opts.tailor) section('FORM READ, ready to tailor', at('answers'), (s) => `${s.id}: ${s.formFile}`);
  else for (const prompt of answerPrompts(at('answers'))) console.log(`\nCV-TAILOR PROMPT\n${prompt}`);
}

/** `cv-text`: the source CV as text for cv-tailor, so a skill needs neither the PDF's path nor a shell's own tools. */
function cvText(): void {
  const profile = join(ROOT, 'profile', 'profile.md');
  if (!existsSync(profile)) fail('profile/profile.md is missing: run /profile');
  const pdf = sourceCvPath(readFileSync(profile, 'utf8'));
  if (!pdf) fail('No "Source CV: <file>.pdf" line in profile/profile.md');
  const pdftotext = findPdftotext();
  if (!pdftotext) fail('pdftotext not found (it comes with poppler, https://poppler.freedesktop.org)');
  const out = resolve(opts.out ?? join(ROOT, 'data', 'tmp', 'cv.txt'));
  mkdirSync(join(out, '..'), { recursive: true });
  try {
    writeFileSync(out, extractPdfText(resolve(ROOT, pdf), pdftotext));
  } catch (e) {
    fail(`${pdf}: not read: ${e instanceof Error ? e.message : e}`);
  }
  console.log(`CV text -> ${relative(ROOT, out).replaceAll('\\', '/')}`);
}

/** Each posting or folder in turn; one that fails is reported and the others still get their PDFs. Returns those that have them. */
function pdf(refs: string[]): string[] {
  const pandoc = findPandoc();
  const browser = findBrowser();
  if (!pandoc) fail('pandoc not found: install it (https://pandoc.org/installing.html), or paste the Markdown into Google Docs and download it as PDF');
  if (!browser) fail('No Chrome or Edge found to print the PDF: install one, or paste the Markdown into Google Docs and download it as PDF');
  const made = refs.filter((ref, i) => {
    if (i) console.log('');
    try {
      pdfOne(ref, { pandoc, browser });
      return true;
    } catch (e) {
      console.error(`${ref}: ${e instanceof Error ? e.message : e}`);
      process.exitCode = 1;
      return false;
    }
  });
  if (existsSync(FILLER)) updateFiller();
  return made;
}

function pdfOne(ref: string, tools: { pandoc: string; browser: string }): void {
  const job = db.prepare('SELECT id, company, title, url, apply_url, status, description FROM jobs WHERE id = ? OR url = ?').get(ref, ref) as
    | { id: string; company: string; title: string; url: string; apply_url: string | null; status: string; description: string }
    | undefined;
  // Absolute, because the headless browser resolves a relative --print-to-pdf path against its own directory.
  const folder = job ? outFolder(job.id) : resolve(ref);
  if (!existsSync(join(folder, 'cv.md'))) throw new Error(`No cv.md in ${folder}: run /tailor or /cv first`);
  // Should the PDFs fail, the last sheet must not go on naming the old ones.
  if (opts.sheet) rmSync(join(folder, 'sheet.md'), { force: true });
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
    const out = markdownToPdf(folder, name, contact, tmp, tools);
    out.missing.forEach((m) => missing.add(m));
    if (out.leftovers.length) warnings.push(`${name}.md still holds ${out.leftovers.join(', ')}: fix it before sending, then run pdf again`);
    const pages = name === 'cv' ? pdfPages(readFileSync(out.pdf)) : null;
    // A general CV, or a copy of one, may run to three pages; a tailored one to two.
    const most = /^general(-|$)/.test(basename(folder)) || cvKind(folder) === 'general' ? 3 : 2;
    if (pages && pages > most) warnings.push(`the CV runs to ${pages} pages: shorten cv.md to ${most}, then run pdf again`);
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
  // With --sheet, the sheet that follows says where to apply and what to send; here only what it does not.
  const say = opts.sheet ? () => {} : console.log;
  if (job) console.log(`${job.company} - ${job.title}`);
  if (job) say(`Apply at: ${job.apply_url || job.url}`);
  say(`Send:\n${files.map((f) => `  ${f}`).join('\n')}`);
  if (claimsNoLetter(folder)) say('No cover letter: the form does not ask for one');
  if (existsSync(join(folder, 'form.md'))) say(`Form answers: ${join(folder, 'form.md')}`);
  if (existsSync(join(folder, 'email.md'))) {
    // An application by email (kariyer.net postings): the same placeholders, filled into a copy the owner sends from their own mail.
    const { text, missing: left } = fillContact(readFileSync(join(folder, 'email.md'), 'utf8'), contact);
    left.forEach((m) => missing.add(m));
    writeFileSync(join(folder, 'email.txt'), text);
    say(`Email to send from your own mail: ${join(folder, 'email.txt')}`);
  }
  if (existsSync(join(folder, 'notes.md'))) say(`Read before sending: ${join(folder, 'notes.md')}`);
  warnings.forEach((w) => console.log(`WARNING: ${w}`));
  if (parseReport.length) console.log(`ATS parse check of the CV PDF (pdftotext):\n${parseReport.map((l) => `  - ${l}`).join('\n')}`);
  if (missing.size) console.log(`Left out, not in config.json "contact": ${[...missing].join(' ')}. Add them there and run pdf again to include them`);
  if (job && !['applied', 'interview', 'offer', 'rejected'].includes(job.status)) say(`After applying: node src/cli.ts status ${job.id} applied`);
}

/** The form `/apply` read last for a posting: from `form` as JSON, or as text from the browser. */
const formFile = (id: string): string | undefined =>
  ['json', 'txt'].map((ext) => join(ROOT, 'data', 'tmp', `apply-form-${fileId(id)}.${ext}`)).filter((f) => existsSync(f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];

/** That form's own page. A link the owner pasted for a Himalayas posting is stored nowhere else (see `form`), and a form with only the usual fields gets no form.md. */
function savedFormUrl(id: string): string | undefined {
  const file = formFile(id);
  if (!file) return undefined;
  const text = readFileSync(file, 'utf8');
  return file.endsWith('.json') ? (JSON.parse(text) as { formUrl?: string }).formUrl : text.match(/^\s*(https?:\/\/\S+)/)?.[1];
}

const FILLER = join(ROOT, 'out', 'filler');

/** Every posting with a CV PDF that waits for the owner to apply. */
function updateFiller(): ReturnType<typeof writeFiller> {
  const jobs = db.prepare("SELECT id, company, title, url, apply_url, status FROM jobs WHERE status IN ('new', 'evaluated', 'saved')").all() as unknown as SheetJob[];
  const { contact = {}, homeCity } = readConfig();
  return writeFiller(FILLER, jobs.map((job) => ({ job: { ...job, form_url: savedFormUrl(job.id) }, folder: outFolder(job.id) })), contact, homeCity);
}

/** `filler [<id>...]`: src/filler.ts. */
function filler(ids: string[]): void {
  const postings = updateFiller();
  console.log(`${postings.length} prepared postings in ${FILLER}`);
  for (const id of ids) {
    const posting = postings.find((p) => p.id === id);
    if (!posting) {
      console.error(`${id}: not prepared, or already applied to: it needs PDFs newer than their Markdown in ${outFolder(id)} (node src/cli.ts pdf ${id})`);
      process.exitCode = 1;
      continue;
    }
    openInBrowser(posting.urls[0] as string);
    console.log(`Opened: ${posting.name}, ${posting.urls[0]}`);
  }
  console.log(`Not loaded yet? Once, in the browser your links open in: chrome://extensions (edge://extensions, opera://extensions), Developer mode on, "Load unpacked", choose ${FILLER}, then pin "is-bul form filler".`);
}

/** `sheet <id|folder> [<id|folder>...]`: src/sheet.ts; reads only, but for `sheet.md` with --save. */
function sheet(refs: string[], save = !!opts.save): void {
  refs.forEach((ref, i) => {
    if (i) console.log('\n======\n');
    const job = db.prepare('SELECT id, company, title, url, apply_url, status FROM jobs WHERE id = ? OR url = ?').get(ref, ref) as SheetJob | undefined;
    const folder = job ? outFolder(job.id) : resolve(ref);
    if (!existsSync(folder)) {
      console.error(`${ref}: no folder ${folder}: run /tailor first`);
      process.exitCode = 1;
      return;
    }
    const rel = relative(ROOT, folder).replaceAll('\\', '/');
    if (job) job.form_url = savedFormUrl(job.id);
    if (!save) {
      console.log(applySheet(folder, rel, job).join('\n'));
      return;
    }
    const formRead = !!job && (existsSync(join(folder, 'form.md')) || !!formFile(job.id));
    const { markdown, brief } = sheetFiles(folder, rel, job, readConfig().contact, formRead);
    writeFileSync(join(folder, 'sheet.md'), markdown);
    console.log(brief.join('\n'));
    // Seven of nine sheets once went out without their form's answers (2026-12-17), so a form nobody read is named here.
    if (job && !formRead) {
      console.log(`WARNING: form not read, so the sheet lacks its questions (fine for a site's own quick apply): ${formPage(job.apply_url || job.url)}`);
    }
  });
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
    arg(0, 'show <id|url> [<id|url>...] [--out <file>] [--alive]');
    show(args);
    if (opts.alive) {
      console.log('');
      await alive(args);
    }
    break;
  case 'save-evals':
    arg(0, 'save-evals <file.json> [<file.json>...] [--check] [--out <file>]');
    saveEvals(args, !!opts.check);
    break;
  case 'triage':
    await triage().catch((e: Error) => fail(e.message));
    break;
  case 'agent':
    arg(1, 'agent <name> "<prompt>" ["<next line of the prompt>"...] [--ai <platform>] [--model <model>]');
    await agent(args[0] as string, args.slice(1).join('\n')).catch((e: Error) => fail(e.message));
    break;
  case 'list':
    await list();
    break;
  case 'status':
    arg(1, 'status <id> [<id>...] <status>');
    setStatus(args.slice(0, -1), args.at(-1) as string);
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
    arg(0, 'alive <id|url> [<id|url>...]');
    await alive(args);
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
    arg(0, 'form <id> [<id>...] [--out <file>] [--url <form url>]');
    await form(args);
    break;
  case 'use-general':
    arg(0, 'use-general <id> [<id>...] [--from <folder>] [--force]');
    useGeneral(args);
    break;
  case 'prepare':
    arg(0, 'prepare <id>[=<form url>] [<id>...] [--from <folder>] [--tailor] [--flagged]');
    await prepare(args);
    break;
  case 'cv-text':
    cvText();
    break;
  case 'pdf': {
    arg(0, 'pdf <id|folder> [<id|folder>...] [--sheet]');
    const made = pdf(args);
    // No sheet without new PDFs: it would name the old ones as the files to upload.
    if (opts.sheet && made.length) {
      console.log('\n======\n');
      sheet(made, true);
    }
    break;
  }
  case 'filler':
    filler(args);
    break;
  case 'sheet':
    arg(0, 'sheet <id|folder> [<id|folder>...] [--save]');
    sheet(args);
    break;
  default:
    console.log(USAGE);
}
