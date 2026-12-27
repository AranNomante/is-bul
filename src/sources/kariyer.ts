import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { twinLookup } from '../db.ts';
import { LANES } from '../evals.ts';
import { laneHint, screen } from '../filter.ts';
import { badRequest, getText } from '../http.ts';
import { decodeEntities, dedupeKey, htmlToText, norm } from '../text.ts';
import type { Config, RawJob } from '../types.ts';

const BASE = 'https://www.kariyer.net';

/**
 * Public search pages (no login) from config.json's `kariyerSearches`, at most MAX_SEARCHES, each read page by page
 * (`cp=<n>`) until a page after the first adds no new card or one comes back shorter than the first, at most MAX_PAGES. Page 1 of
 * every search comes before any page 2, so busy searches do not take all the requests.
 * robots.txt allows /is-ilanlari and ?kw=; it disallows /filtre, ?ckw and ?v=.
 * Detail pages: only for cards that pass the location and lane filter.
 * The site's bot check (PerimeterX) answered 403 with a captcha after ~95 requests in an hour (2026-12-07), so a run
 * sends at most REQUEST_BUDGET requests (owner decision 2026-12-15): list pages first, at most MAX_LIST_PAGES of them,
 * then details with the rest.
 */
const MAX_SEARCHES = 12;
const MAX_PAGES = 5;
const REQUEST_BUDGET = 70;
const MAX_LIST_PAGES = 40;
const DISALLOWED = /\/filtre|[?&](ckw|v)=/;
export const PAUSE_MS = 3000;

export interface KariyerCard {
  id: string;
  path: string;
  title: string;
  company: string;
  /** Empty for remote postings. */
  location: string;
  /** "İş Yerinde", "Hibrit" or "Uzaktan / Remote". */
  workModel: string;
  workType: string;
  sector: string;
  /** Relative age as shown, e.g. "3 gün". */
  age: string;
}

const attr = (s: string, name: string): string => decodeEntities(s.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '').trim();
const inner = (s: string, re: RegExp): string => decodeEntities(s.match(re)?.[1] ?? '').trim();

/** Job cards of a search result page, without duplicates (sponsored cards repeat). */
export function parseKariyerList(html: string): KariyerCard[] {
  const cards = new Map<string, KariyerCard>();
  for (const chunk of html.split('data-test="ad-card"').slice(1)) {
    const link = chunk.match(/href="(\/is-ilani\/[^"]*-(\d+))"/);
    if (!link) continue;
    const id = link[2] as string;
    if (cards.has(id)) continue;
    cards.set(id, {
      id,
      path: link[1] as string,
      title: inner(chunk, /data-test="ad-card-title"[^>]*>([^<]*)/),
      company: inner(chunk, /data-test="subtitle"[^>]*>([^<]*)/),
      location: inner(chunk, /data-test="location"[^>]*>([^<]*)/),
      workModel: attr(chunk, 'workModelText'),
      workType: attr(chunk, 'workTypeText'),
      sector: attr(chunk, 'sectorName'),
      age: attr(chunk, 'time'),
    });
  }
  return [...cards.values()];
}

/** The posting text and date of a detail page; the date comes from the title ("... İş İlanı - 04.12.2026"). */
export function parseKariyerDetail(html: string): { description: string; postedAt: string | null } {
  const start = html.indexOf('data-test="qualifications-and-job-description"');
  const footer = html.indexOf('job-detail-description-footer', start);
  const end = footer < 0 ? undefined : html.lastIndexOf('<', footer);
  const body = start < 0 ? '' : html.slice(html.indexOf('>', start) + 1, end);
  const date = html.match(/<title>[^<]*?(\d{2})\.(\d{2})\.(\d{4})\s*<\/title>/);
  return {
    description: htmlToText(body),
    postedAt: date ? `${date[3]}-${date[2]}-${date[1]}T00:00:00.000Z` : null,
  };
}

/** A search path for page `page` (1-based); page 1 is the path as given. */
export function pageUrl(path: string, page: number): string {
  return page === 1 ? path : `${path}${path.includes('?') ? '&' : '?'}cp=${page}`;
}

const UNIT_MS: Record<string, number> = { dakika: 60_000, saat: 3_600_000, gün: 86_400_000, hafta: 604_800_000, ay: 2_592_000_000 };

/** "3 gün" (3 days ago) as an ISO time; null when the text is not a relative age. */
export function ageToIso(age: string, now = Date.now()): string | null {
  const m = age.trim().match(/^(\d+)\s*(dakika|saat|gün|hafta|ay)/);
  return m ? new Date(now - Number(m[1]) * (UNIT_MS[m[2] as string] as number)).toISOString() : null;
}

function toRawJob(c: KariyerCard, detail?: { description: string; postedAt: string | null }): RawJob {
  const facts = [c.workModel, c.workType, c.sector && `Sektör: ${c.sector}`].filter(Boolean).join(' · ');
  return {
    source: 'kariyer',
    externalId: c.id,
    company: c.company || 'Gizli Firma',
    title: c.title,
    location: [c.location, c.workModel].filter(Boolean).join(', '),
    remote: c.workModel ? /uzaktan|remote/i.test(c.workModel) : null,
    url: BASE + c.path,
    description: detail?.description ? `${facts}\n\n${detail.description}` : facts,
    salary: null,
    postedAt: detail?.postedAt ?? ageToIso(c.age),
  };
}

// Personal, non-commercial use only (kariyer.net Genel Koşullar); link back to the posting; keep volume low.
export async function fetchKariyer(config: Config, db: DatabaseSync): Promise<RawJob[]> {
  const searches = config.kariyerSearches.slice(0, MAX_SEARCHES);
  const bad = searches.find((p) => !p.startsWith('/is-ilanlari') || DISALLOWED.test(p));
  if (bad) throw new Error(`kariyer.net: search path "${bad}" is outside what robots.txt allows`);
  const cards = new Map<string, KariyerCard>();
  let requests = 0;
  let failed: Error | undefined;
  let refused = false;
  // The searches still being read, with the number of cards on their first page.
  const open = new Map(searches.map((path) => [path, 0]));
  lists: for (let page = 1; page <= MAX_PAGES; page++) {
    for (const path of [...open.keys()]) {
      if (requests >= MAX_LIST_PAGES) break lists;
      if (requests) await sleep(PAUSE_MS);
      requests++;
      let list: KariyerCard[];
      try {
        list = parseKariyerList(await getText(BASE + pageUrl(path, page)));
      } catch (e) {
        failed = e as Error;
        // A search the site turns down is left out. Any other failure is usually the bot check: no more requests this run,
        // the cards so far are kept.
        refused = !badRequest(e);
        console.warn(`kariyer: ${path} page ${page} failed (${failed.message}); ${refused ? 'no more requests this run' : 'search left out'}`);
        if (refused) break lists;
        open.delete(path);
        continue;
      }
      const before = cards.size;
      for (const c of list) if (!cards.has(c.id)) cards.set(c.id, c);
      if (page === 1) open.set(path, list.length);
      // No new card means the last page was passed (or the site ignored the page number), but on page 1 only that another
      // search listed them; a short page is the last.
      if (!list.length || (page > 1 && cards.size === before) || list.length < (open.get(path) as number)) open.delete(path);
    }
  }
  if (!cards.size) throw failed ?? new Error('kariyer.net: no job cards on any search page (layout changed, or blocked)');

  const jobs = [...cards.values()].map((c) => toRawJob(c));
  // Lists carry no description, so fetch details for new postings the pre-filter would keep and no stored posting repeats,
  // then for stored postings that still have card text only (fetch fills those in); core lane first, then remote or in the home city.
  // A stored description without a blank line is card text only: toRawJob adds the detail after one.
  const rows = db.prepare("SELECT id, description, status FROM jobs WHERE source = 'kariyer'").all() as { id: string; description: string; status: string }[];
  const twinOf = twinLookup(db);
  const known = new Set(jobs.filter((j) => twinOf(dedupeKey(j.company, j.title), false, j.postedAt)));
  const stored = new Map(rows.map((r) => [r.id, !r.description.includes('\n\n') && !['skipped', 'rejected', 'closed'].includes(r.status)]));
  const stub = (j: RawJob): boolean | undefined => stored.get(`kariyer:${j.externalId}`);
  const home = norm(config.homeCity);
  const rank = (j: RawJob): number =>
    (stub(j) ? 10 : 0) + LANES.indexOf(laneHint(j.title, config) as string) * 2 + (j.remote || norm(j.location).includes(home) ? 0 : 1);
  const wanted = jobs
    .filter((j) => 'lane' in screen(j, config) && (stub(j) ?? !known.has(j)))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, refused ? 0 : REQUEST_BUDGET - requests);
  for (const job of wanted) {
    await sleep(PAUSE_MS);
    const card = cards.get(job.externalId) as KariyerCard;
    try {
      Object.assign(job, toRawJob(card, parseKariyerDetail(await getText(job.url))));
    } catch (e) {
      // A posting taken down meanwhile keeps its card text. Anything else is usually the bot check: stop here instead of
      // retrying; the remaining postings keep theirs.
      const gone = badRequest(e);
      console.warn(`kariyer: detail ${job.externalId} failed (${(e as Error).message})${gone ? '' : '; no more details this run'}`);
      if (!gone) break;
    }
  }
  return jobs;
}
