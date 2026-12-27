import type { DatabaseSync } from 'node:sqlite';
import { twinLookup } from './db.ts';
import { dropReason, isStale, MAX_AGE_DAYS, OFF_BOARD_DAYS, OWN_BOARDS, screen, type SkipReason } from './filter.ts';
import { guard } from './guard.ts';
import { localDate } from './outcome.ts';
import { GONE_NOTE } from './sources/alive.ts';
import { dedupeKey, mergeLocations } from './text.ts';
import { transaction } from './transaction.ts';
import type { Config, RawJob } from './types.ts';

/** Sources whose posting URL is the employer's own page. */
const EMPLOYER_PAGES = [...OWN_BOARDS, 'websearch'];

/**
 * Deletes stored postings the owner has not acted on (status new or evaluated, no `out/<id>/` folder (`hasFolder`), no recorded event) that the
 * pre-filter now drops: older than MAX_AGE_DAYS, from the day last seen when it has no date (on a watched company's own board: gone from it for OFF_BOARD_DAYS when this fetch read it (`read`: source keys), or not seen for MAX_AGE_DAYS), a blocked company, an AI interview, a blocked country, or on-site in a Turkish
 * city outside `onsiteCities`; and a Himalayas posting whose role is also stored from elsewhere. They would only cost triage tokens. A posting still waiting for triage goes through the whole
 * pre-filter again, so a change to the lanes or keywords in config.json reaches it: it moves to its new lane, or goes when no
 * lane takes its title.
 */
export function removeDropped(db: DatabaseSync, config: Config, hasFolder: (id: string) => boolean, read: Set<string>): string {
  const counts: Record<string, number> = {};
  const twinOf = twinLookup(db);
  let moved = 0;
  const delEval = db.prepare('DELETE FROM evaluations WHERE job_id = ?');
  const delJob = db.prepare('DELETE FROM jobs WHERE id = ?');
  const setLane = db.prepare('UPDATE jobs SET lane_hint = ?, relevance = ? WHERE id = ?');
  transaction(db, () => {
    // Read inside the transaction: a posting another command marks applied meanwhile must not be deleted.
    const rows = (
      db
        .prepare(`SELECT id, status, source, company, title, url, description, location, remote, posted_at, last_seen, lane_hint, relevance FROM jobs
        WHERE status IN ('new', 'evaluated') AND id NOT IN (SELECT job_id FROM events)
        ORDER BY source = 'himalayas' -- last: a copy that goes in this run is no duplicate`)
        .all() as unknown as {
        id: string;
        status: string;
        source: RawJob['source'];
        company: string;
        title: string;
        url: string;
        description: string;
        location: string;
        remote: number | null;
        posted_at: string | null;
        last_seen: string;
        lane_hint: string;
        relevance: number;
      }[]
    ).map((r) => ({ ...r, remote: r.remote === null ? null : r.remote === 1 }));
    for (const r of rows) {
      const job = { ...r, externalId: r.id, salary: null, postedAt: r.posted_at ?? r.last_seen };
      let reason: SkipReason | 'duplicate' | null;
      if (r.status === 'new') {
        const pf = screen(job, config);
        reason = 'skip' in pf ? pf.skip : null;
        if ('lane' in pf && (pf.lane !== r.lane_hint || pf.relevance !== r.relevance)) {
          setLane.run(pf.lane, pf.relevance, r.id);
          if (pf.lane !== r.lane_hint) moved++;
        }
      } else {
        reason = dropReason(job, config);
      }
      // A board that was skipped or refused the request says nothing about its postings; one no longer watched is never read, hence the longer limit.
      const limit = read.has(r.id.split(':', 2).join(':')) ? OFF_BOARD_DAYS : MAX_AGE_DAYS;
      if (OWN_BOARDS.includes(r.source) && isStale(r.last_seen, Date.now(), limit)) reason ??= 'stale';
      // `storeJobs` gives the employer's posting a row of its own next to a Himalayas one: only one of the two is offered.
      if (r.source === 'himalayas' && twinOf(dedupeKey(r.company, r.title), true)) reason ??= 'duplicate';
      // A tailored posting stays until the owner records what they did with it.
      if (!reason || hasFolder(r.id)) continue;
      delEval.run(r.id);
      delJob.run(r.id);
      counts[reason] = (counts[reason] ?? 0) + 1;
    }
  });
  const parts = Object.entries(counts).map(([reason, k]) => `${k} ${reason}`);
  return `${moved ? ` Moved to another lane: ${moved}.` : ''}${parts.length ? ` Removed from the database: ${parts.join(', ')}.` : ''}`;
}

/** How long `storeJobs` names such a posting: without a limit every fetch would name it again for as long as it is listed. */
const NAMED_DAYS = 7;

/** Starts the source's minimum interval: before a fetch, and again once its postings are stored. */
export function logFetch(db: DatabaseSync, sourceKey: string, ts: string): void {
  db.prepare(`INSERT INTO fetch_log (source_key, last_run) VALUES (?, ?)
    ON CONFLICT (source_key) DO UPDATE SET last_run = excluded.last_run`).run(sourceKey, ts);
}

/**
 * Stores one source's postings: the integrity check, the pre-filter, then a new row, a filled-in description, or a twin
 * row's extra city; a row without an employer link takes one from a later fetch or a twin; a row `alive` closed opens again when its
 * own board lists it. Prints the source's counts, names the postings of the last NAMED_DAYS left out for a twin the owner skipped or
 * was rejected for although they were published after it was stored (another job may have the same title), one per title, and returns how
 * many postings are new.
 */
export function storeJobs(db: DatabaseSync, config: Config, sourceKey: string, jobs: RawJob[], ts: string): number {
  const stored = db.prepare('SELECT description, status, notes, first_seen FROM jobs WHERE id = ?');
  // The same role in another source, or in another city of the same source, is one row that lists the cities.
  const twinOf = twinLookup(db, Date.parse(ts));
  // The row is remote when one of its postings is, and on-site only when all are.
  const addCity = db.prepare(`UPDATE jobs SET location = ?1,
    remote = CASE WHEN remote = 1 OR ?2 = 1 THEN 1 WHEN remote = 0 AND ?2 = 0 THEN 0 END WHERE id = ?3`);
  const touch = db.prepare('UPDATE jobs SET last_seen = ? WHERE id = ?');
  // Never on a Himalayas posting (its API terms), nor over a link the owner gave.
  const addLink = db.prepare(`UPDATE jobs SET apply_url = ?, apply_questions = ?
    WHERE id = ? AND source IN ('freehire', 'linkedin') AND coalesce(apply_url, '') = ''`);
  const reopen = db.prepare(`UPDATE jobs SET notes = notes || ?1, status = CASE WHEN EXISTS (SELECT 1 FROM evaluations WHERE job_id = ?2) THEN 'evaluated' ELSE 'new' END
    WHERE id = ?2`);
  // A source may first store a short description and send the full one later (kariyer.net cards, then detail pages).
  const fillIn = db.prepare('UPDATE jobs SET description = ?, posted_at = coalesce(?, posted_at), status = ?, flags = ? WHERE id = ?');
  const dropEval = db.prepare('DELETE FROM evaluations WHERE job_id = ?');
  const fill = (job: RawJob, status: string, id: string, flags: string[]): void => {
    // A triage of the short text is stale: unless the owner has acted on the posting, it goes back to triage.
    const retriage = status === 'new' || status === 'evaluated';
    if (retriage) dropEval.run(id);
    fillIn.run(job.description, job.postedAt, retriage ? 'new' : status, flags.join('; '), id);
  };
  const insert = db.prepare(`INSERT INTO jobs
    (id, source, company, title, location, remote, url, description, salary, posted_at, dedupe_key, lane_hint, relevance, first_seen, last_seen, flags,
      apply_url, apply_questions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  let kept = 0;
  let fresh = 0;
  let duplicates = 0;
  let filled = 0;
  let reopened = 0;
  const skipped: Partial<Record<SkipReason, number>> = {};
  const hidden = new Map<string, string>();
  transaction(db, () => {
    for (const raw of jobs) {
      // The integrity check comes first, so the pre-filter and every agent see the cleaned text.
      const { job, flags } = guard(raw);
      const id = `${job.source}:${job.externalId}`;
      const old = stored.get(id) as { description: string; status: string; notes: string } | undefined;
      // Only a description that extends the stored one counts as filled in, not an edited one.
      const longer = old !== undefined && job.description.length > old.description.length && job.description.startsWith(old.description);
      const pf = screen(job, config);
      // Still listed, also when a change to the title words rejects it; one that itself changed (place, permit, AI interview) is as good as gone.
      if (old && (!('skip' in pf) || pf.skip === 'title' || pf.skip === 'language')) touch.run(ts, id);
      if ('skip' in pf) {
        skipped[pf.skip] = (skipped[pf.skip] ?? 0) + 1;
        // A stored posting still gets the full text that rules it out, so `removeDropped` can delete it.
        if (longer) fill(job, old.status, id, flags);
        continue;
      }
      kept++;
      const key = dedupeKey(job.company, job.title);
      const page = job.applyUrl ?? (EMPLOYER_PAGES.includes(job.source) ? job.url : null);
      if (old) {
        // Only what `alive` closed (the owner's own "closed" stays), and only when no other source brought the role meanwhile.
        if (old.status === 'closed' && OWN_BOARDS.includes(job.source) && GONE_NOTE.test(old.notes.trimEnd().split('\n').at(-1) as string) && !twinOf(key, true)) {
          reopen.run(`${localDate(new Date(ts))} opened again: back on its board\n`, id);
          old.status = 'evaluated';
          reopened++;
        }
        if (page) addLink.run(page, job.applyQuestions ?? null, id);
        if (longer) {
          fill(job, old.status, id, flags);
          filled++;
        }
        continue;
      }
      const twin = twinOf(key, page !== null);
      if (twin) {
        touch.run(ts, twin.id);
        // A flagged duplicate gives nothing: its text would reach the agents, and its link the owner, without the owner's yes.
        if (!flags.length) {
          if (page) addLink.run(page, job.applyQuestions ?? null, twin.id);
          addCity.run(mergeLocations(twin.location, job.location), job.remote === null ? null : Number(job.remote), twin.id);
        }
        // A web search stored only the result's snippet: the posting's own text takes its place.
        const { description, status, first_seen } = stored.get(twin.id) as { description: string; status: string; first_seen: string };
        if (twin.id.startsWith('websearch:') && job.source !== 'websearch' && job.description.length > description.length) {
          fill(job, status, twin.id, flags);
        }
        if (!flags.length && !hidden.has(key) && ['skipped', 'rejected'].includes(status) && (job.postedAt ?? '') > first_seen && !isStale(job.postedAt, Date.parse(ts), NAMED_DAYS)) {
          hidden.set(key, `  ${job.company} - ${job.title}: ${page ?? job.url} (${twin.id} is ${status})`);
        }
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
        job.applyUrl ?? null,
        job.applyQuestions ?? null,
      );
      fresh++;
    }
    logFetch(db, sourceKey, ts);
  });
  // Why the rest were left out, most first: a place out of reach, a title in no lane, too old and so on.
  const why = Object.entries(skipped)
    .sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `${n} ${reason}`)
    .join(', ');
  console.log(
    `${sourceKey}: ${jobs.length} fetched, ${kept} kept, ${fresh} new${filled ? `, ${filled} filled in` : ''}${reopened ? `, ${reopened} opened again` : ''}${duplicates ? `, ${duplicates} duplicates` : ''}${why ? ` (left out: ${why})` : ''}`,
  );
  if (hidden.size) console.log(`${sourceKey}: SAME TITLE as one you skipped or were rejected for, but published later, so not stored:\n${[...hidden.values()].join('\n')}`);
  return fresh;
}
