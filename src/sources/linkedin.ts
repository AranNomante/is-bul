import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { twinLookup } from '../db.ts';
import { LANES } from '../evals.ts';
import { laneHint, OPEN_NOTE, screen, widenLocation } from '../filter.ts';
import { badRequest, getText } from '../http.ts';
import { decodeEntities, dedupeKey, htmlToText, toIso } from '../text.ts';
import type { Config, LinkedinSearch, RawJob } from '../types.ts';

const BASE = 'https://www.linkedin.com';
/**
 * LinkedIn's guest job search (no login): `seeMoreJobPostings` returns up to 10 cards a page, `jobPosting/<id>` one
 * posting's page with its description. Both answer 429 often; `request` retries with backoff (owner decision
 * 2026-12-11). A run reads at most MAX_SEARCHES searches, each until a page comes back short (at most MAX_PAGES), and
 * at most MAX_DETAILS detail pages, 3 s apart (owner decision 2026-12-15), and stops at the first request that still
 * fails, but for a search or a posting the site turns down (400, 404 or 422), which it leaves out. LinkedIn's terms ban automated access: personal use only.
 */
const MAX_SEARCHES = 12;
const MAX_PAGES = 10;
const MAX_DETAILS = 60;
const PAUSE_MS = 3000;
/** Posted in the last week. */
const POSTED_WITHIN = 'r604800';
/** A posting read and left out is not read again while the searches can still list it. */
const READ_DAYS = 8;

export interface LinkedinCard {
  id: string;
  title: string;
  company: string;
  location: string;
  /** YYYY-MM-DD, or '' when the card has none. */
  date: string;
}

const clean = (s: string): string => decodeEntities(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** The job cards of one search page. */
export function parseLinkedinCards(html: string): LinkedinCard[] {
  const cards = new Map<string, LinkedinCard>();
  for (const chunk of html.split('data-entity-urn="urn:li:jobPosting:').slice(1)) {
    const id = chunk.match(/^(\d+)/)?.[1];
    if (!id || cards.has(id)) continue;
    const title = clean(chunk.match(/class="base-search-card__title"[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? '');
    if (!title) continue;
    cards.set(id, {
      id,
      title,
      company: clean(chunk.match(/class="base-search-card__subtitle"[^>]*>([\s\S]*?)<\/h4>/i)?.[1] ?? ''),
      location: clean(chunk.match(/class="job-search-card__location"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? ''),
      date: chunk.match(/class="job-search-card__listdate[^"]*"[^>]*datetime="(\d{4}-\d{2}-\d{2})"/i)?.[1] ?? '',
    });
  }
  return [...cards.values()];
}

/** The description of a posting page: the `show-more-less-html__markup` div, up to its matching closing tag. */
export function parseLinkedinDetail(html: string): string {
  const open = html.match(/<div[^>]*class="[^"]*show-more-less-html__markup[^"]*"[^>]*>/i);
  if (!open || open.index === undefined) return '';
  const start = open.index + open[0].length;
  const tags = /<(\/?)div\b[^>]*>/gi;
  tags.lastIndex = start;
  let depth = 1;
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return htmlToText(html.slice(start, m.index));
  }
  return htmlToText(html.slice(start));
}

export function searchUrl(s: LinkedinSearch, page: number): string {
  const params = new URLSearchParams({ keywords: s.keywords, location: s.location, f_TPR: POSTED_WITHIN });
  if (s.remote) params.set('f_WT', '2');
  params.set('start', String(page * 10));
  return `${BASE}/jobs-guest/jobs/api/seeMoreJobPostings/search?${params}`;
}

function toRawJob(c: LinkedinCard, remote: boolean, description = ''): RawJob {
  return {
    source: 'linkedin',
    externalId: c.id,
    company: c.company,
    title: c.title,
    location: c.location,
    remote: remote || null,
    url: `${BASE}/jobs/view/${c.id}`,
    description,
    salary: null,
    postedAt: toIso(c.date || null),
  };
}

export async function fetchLinkedin(config: Config, db: DatabaseSync): Promise<RawJob[]> {
  const jobs = new Map<string, RawJob>();
  let first = true;
  let failed: Error | undefined;
  let refused = false;
  search: for (const s of (config.linkedinSearches ?? []).slice(0, MAX_SEARCHES)) {
    for (let page = 0; page < MAX_PAGES; page++) {
      if (!first) await sleep(PAUSE_MS);
      first = false;
      let cards: LinkedinCard[];
      try {
        cards = parseLinkedinCards(await getText(searchUrl(s, page)));
      } catch (e) {
        failed = e as Error;
        // A search the site turns down is left out; any other failure means LinkedIn is limiting this run.
        refused = !badRequest(e);
        console.warn(`linkedin: search "${s.keywords}" failed (${failed.message}); ${refused ? 'no more requests this run' : 'search left out'}`);
        if (refused) break search;
        break;
      }
      for (const c of cards) if (!jobs.has(c.id)) jobs.set(c.id, toRawJob(c, !!s.remote));
      if (cards.length < 10) break;
    }
  }
  if (failed && !refused && !jobs.size) throw failed;
  if (!jobs.size) {
    if (!first && !failed) console.warn('linkedin: no job card on any search page (layout changed, or nothing was posted)');
    return [];
  }
  const rows = db.prepare("SELECT id, location FROM jobs WHERE source = 'linkedin' AND description != ''").all() as { id: string; location: string }[];
  const stored = new Set(rows.map((r) => r.id));
  // The card names the country only: without the note the pre-filter would drop a posting it kept.
  for (const r of rows) {
    const j = jobs.get(r.id.slice('linkedin:'.length));
    if (j && r.location.includes(OPEN_NOTE)) j.location = r.location;
  }
  const twinOf = twinLookup(db);
  for (const j of jobs.values()) {
    const id = `linkedin:${j.externalId}`;
    // The same role stored from another source or city: its text is there already.
    if ((twinOf(dedupeKey(j.company, j.title), false, j.postedAt)?.id ?? id) !== id) stored.add(id);
  }
  // Only postings with their text are returned: a card alone would be triaged on its title, then again once the text
  // comes. Cards left without text this run come back in a later search. Stored ones are returned to mark them seen.
  const withText = (): RawJob[] => [...jobs.values()].filter((j) => j.description || stored.has(`linkedin:${j.externalId}`));
  // A refused search means LinkedIn is limiting this run: no detail requests on top.
  if (refused) return withText();

  // Cards carry no description: fetch it for new postings the pre-filter would keep, core lane first. LinkedIn lists a remote
  // posting under one country even when it is open to many, so one that only its place rules out is read too, after the others.
  // The newest come first, so no search takes all the reads, and a role listed once per country is read once a run.
  const outOfReach = (j: RawJob): boolean => {
    const pf = screen(j, config);
    return 'skip' in pf && pf.skip === 'location';
  };
  const lane = (j: RawJob): number => LANES.indexOf(laneHint(j.title, config) as string);
  db.prepare('DELETE FROM linkedin_read WHERE read_at < ?').run(new Date(Date.now() - READ_DAYS * 86_400_000).toISOString());
  const read = new Set((db.prepare('SELECT id FROM linkedin_read').all() as { id: string }[]).map((r) => r.id));
  const markRead = db.prepare('INSERT OR REPLACE INTO linkedin_read (id, read_at) VALUES (?, ?)');
  const roles = new Set<string>();
  const wanted = [...jobs.values()]
    .filter((j) => !stored.has(`linkedin:${j.externalId}`) && !read.has(j.externalId))
    .filter((j) => 'lane' in screen(j.remote && outOfReach(j) ? { ...j, location: '' } : j, config))
    .sort((a, b) => lane(a) - lane(b) || Number(outOfReach(a)) - Number(outOfReach(b)) || (b.postedAt ?? '').localeCompare(a.postedAt ?? ''))
    .filter((j) => {
      const key = dedupeKey(j.company, j.title);
      return !roles.has(key) && roles.add(key);
    });
  const left = wanted.length - MAX_DETAILS;
  if (left > 0) console.warn(`linkedin: ${left} posting${left > 1 ? 's' : ''} left unread, a run reads ${MAX_DETAILS}`);
  let pages = 0;
  let noText = 0;
  for (const job of wanted.slice(0, MAX_DETAILS)) {
    await sleep(PAUSE_MS);
    try {
      job.description = parseLinkedinDetail(await getText(`${BASE}/jobs-guest/jobs/api/jobPosting/${job.externalId}`));
    } catch (e) {
      // A posting taken down meanwhile says nothing about the next one.
      const gone = badRequest(e);
      console.warn(`linkedin: detail ${job.externalId} failed (${(e as Error).message})${gone ? '' : '; no more details this run'}`);
      if (gone) continue;
      break;
    }
    pages++;
    if (!job.description) noText++;
    job.location = widenLocation(job.location, job.remote, job.description);
    if (job.description && 'skip' in screen(job, config)) markRead.run(job.externalId, new Date().toISOString());
  }
  if (noText) console.warn(`linkedin: no text on ${noText} of ${pages} posting pages (layout changed?); those postings are left out`);
  return withText();
}
