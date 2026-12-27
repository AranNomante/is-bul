import { setTimeout as sleep } from 'node:timers/promises';
import { widenLocation } from '../filter.ts';
import { badRequest, getJson } from '../http.ts';
import { htmlToText, toIso } from '../text.ts';
import type { Config, RawJob } from '../types.ts';

export interface FreehireJob {
  public_slug: string;
  title: string;
  company: string;
  /** Free text from the ATS. */
  location?: string;
  /** The posting on its ATS; empty for most, which then have only a tracking link robots.txt disallows. */
  url?: string;
  /** The board freehire read it from ("greenhouse", "jobgether"), and the posting's id there: "<board>:<job id>" on an ATS. */
  source?: string;
  external_id?: string;
  /** Required questions beyond name, contact details, CV and cover letter, for the forms freehire could read. */
  apply_questions?: number | null;
  description?: string;
  work_mode?: 'remote' | 'hybrid' | 'onsite';
  /** ISO 3166 alpha-2, lowercase: where freehire resolved the posting to be open. */
  countries?: string[];
  posted_at?: string | null;
  enrichment?: { salary_min?: number; salary_max?: number; salary_currency?: string };
}

const BASE = 'https://freehire.me';
// Searches from config.json's `freehireSearches`, at most MAX_QUERIES, each run once per scope and read page by page until the
// results run out (at most MAX_PAGES): a request returns the full descriptions of PAGE_SIZE postings (the API's maximum) from
// the last MAX_DAYS days.
const MAX_QUERIES = 20;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const MAX_DAYS = 30;
// The API takes 2 requests with an `offset` a second (after a burst of 50): two scopes side by side, each this long apart.
const WORKERS = 2;
const PAUSE_MS = 1000;
const SCOPES: Record<string, string>[] = [
  // Employers' own boards, open to Turkey by freehire's reading.
  { source_type: 'ats', countries: 'tr' },
  // Employers' own boards, remote in Europe, worldwide or with no place freehire could read (`none`): most postings that say
  // "Europe", "EMEA" or "Anywhere" carry no Turkey tag.
  { source_type: 'ats', regions: 'eu,global,none', work_mode: 'remote' },
  // Other job boards, open to Turkey. WhatJobs only reposts: 39 of 131 good matches by 2026-12-17, and not one application.
  { source_type_exclude: 'ats', source_exclude: 'whatjobs-tr', countries: 'tr', q_fields: 'title' },
  // Other job boards, remote in Europe or worldwide. Both board scopes search titles only, to keep the requests of a run down.
  { source_type_exclude: 'ats', source_exclude: 'whatjobs', regions: 'eu,global', work_mode: 'remote', q_fields: 'title' },
];

// Boards left out: many of their postings need the language named here, which the text freehire has rarely says, or a sign-up or a paid account (`null`).
const LEFT_OUT: Record<string, string | null> = { djinni: 'ukrainian', dou: 'ukrainian', cleverstaff: 'ukrainian', getmatch: 'russian', devglobaljobs: null, remjobs: null };

// A posting's page on its employer's board, from freehire's `source` and `external_id`: its own link is a redirect robots.txt
// disallows. Checked on real postings (docs/sources.md); a board missing here gets no link rather than a guessed one.
// shortcut: a Lever board hosted in the EU (8 of 71 tried) answers on jobs.eu.lever.co only, so its link is dead; try that host
// too if Lever postings come to matter more.
const BOARD_PAGE: Record<string, (board: string, id: string) => string> = {
  ashby: (b, id) => `https://jobs.ashbyhq.com/${b}/${id}`,
  bamboohr: (b, id) => `https://${b}.bamboohr.com/careers/${id}`,
  breezy: (b, id) => `https://${b}.breezy.hr/p/${id}`,
  comeet: (b, id) => `https://www.comeet.com/jobs/${b}/x/${id}`,
  dover: (b, id) => `https://app.dover.com/apply/${b}/${id}`,
  freshteam: (b, id) => `https://${b}.freshteam.com/jobs/${id}`,
  greenhouse: (b, id) => `https://job-boards.greenhouse.io/${b}/jobs/${id}`,
  jazzhr: (b, id) => `https://${b}.applytojob.com/apply/${id}`,
  lever: (b, id) => `https://jobs.lever.co/${b}/${id}`,
  manatal: (b, id) => `https://www.careers-page.com/${b}/job/${id}`,
  personio: (b, id) => `https://${b}.jobs.personio.com/job/${id}`,
  // `fetch` then swaps the id for the slug Recruitee's pages go by (src/cli.ts).
  recruitee: (b, id) => `https://${b}.recruitee.com/o/${id}`,
  rippling: (b, id) => `https://ats.rippling.com/${b}/jobs/${id}`,
  smartrecruiters: (b, id) => `https://jobs.smartrecruiters.com/${b}/${id}`,
  softgarden: (b, id) => `https://${b}.softgarden.io/job/${id}`,
  successfactors: (b, id) => `https://${b}/job/x/${id}/`,
  teamtailor: (b, id) => `https://${b}/jobs/${id}`,
  traffit: (b, id) => `https://${b}.traffit.com/public/an/${id}`,
  workable: (b, id) => `https://apply.workable.com/${b}/j/${id}/`,
  workday: (b, id) => `https://${b}${id}`,
  zohorecruit: (b, id) => `https://${b}/jobs/Careers/${id}`,
};

export function boardPage(j: Pick<FreehireJob, 'source' | 'external_id'>): string | null {
  const [, board, id] = j.external_id?.match(/^([\w.%/-]+):([^\s<>"'\\]+)$/) ?? [];
  if (!j.source || !board || !id || !Object.hasOwn(BOARD_PAGE, j.source)) return null;
  return (BOARD_PAGE[j.source] as (board: string, id: string) => string)(board, id);
}

function salary(e: FreehireJob['enrichment']): string | null {
  if (!e?.salary_min && !e?.salary_max) return null;
  const range = [e.salary_min, e.salary_max].filter(Boolean).join('–');
  return e.salary_currency ? `${range} ${e.salary_currency}` : range;
}

// A posting that names up to this many countries is remote within them; a longer list is a region.
const FEW_COUNTRIES = 5;

/**
 * A posting open to many countries lists them all; the location names Turkey instead, so triage reads no list. One open in a
 * few countries without Turkey says so, and the pre-filter drops it unless its own location names a wider place. The list is
 * freehire's own reading of the posting, not the employer's word, and the location says so: worded as a plain fact, a check
 * once took it for the employer's word. The pre-filter never takes the guess for a reason to keep a posting.
 */
function location(j: FreehireJob): string {
  const countries = j.countries ?? [];
  const loc = (j.location ?? '').trim();
  const short = loc.length > 80 ? `${loc.slice(0, 77)}…` : loc;
  if (countries.includes('tr')) return countries.length === 1 ? loc : `${short || 'Remote'}; freehire's guess: Turkey and ${countries.length - 1} other countries`;
  return countries.length && countries.length <= FEW_COUNTRIES ? `${loc || 'Remote'}; freehire's guess: ${countries.join(', ').toUpperCase()} only` : loc;
}

export function toRawJob(j: FreehireJob): RawJob {
  const remote = j.work_mode ? j.work_mode === 'remote' : null;
  const description = htmlToText(j.description ?? '');
  return {
    source: 'freehire',
    externalId: j.public_slug,
    company: j.company,
    title: j.title,
    // freehire tags many remote postings with the employer's country only.
    location: widenLocation(location(j), remote, description),
    remote,
    url: j.url || `${BASE}/jobs/${j.public_slug}`,
    applyUrl: j.url || boardPage(j),
    applyQuestions: j.apply_questions ?? null,
    description,
    salary: salary(j.enrichment),
    postedAt: toIso(j.posted_at),
  };
}

/** Whether a search has a page after `page` (0-based): `meta.total` goes past it, or without a total this one was full. A page before the last may be a posting short. */
export function morePages(got: number, page: number, total?: number): boolean {
  return total === undefined ? got === PAGE_SIZE : got > 0 && (page + 1) * PAGE_SIZE < total;
}

// Public API, no key: https://freehire.me (open-source aggregator of ATS platforms and job boards).
// Terms: without an API plan, for personal and non-commercial use; robots.txt disallows /api/v1/go/, never requested.
export async function fetchFreehire(config: Config): Promise<RawJob[]> {
  const jobs = new Map<string, RawJob>();
  const leftOut = Object.keys(LEFT_OUT).filter((board) => !config.languages?.includes(LEFT_OUT[board] ?? ''));
  // A search the site turns down is left out; any other failure ends the run, in every scope. The postings read so far are kept.
  let failed: Error | undefined;
  let stopped = false;
  const search = async (scope: Record<string, string>): Promise<void> => {
    for (const q of (config.freehireSearches ?? []).slice(0, MAX_QUERIES)) {
      for (let page = 0; page < MAX_PAGES; page++) {
        if (stopped) return;
        const params = new URLSearchParams({
          q,
          ...scope,
          posted_within_days: String(MAX_DAYS),
          limit: String(PAGE_SIZE),
          description_format: 'html',
        });
        if (page) {
          await sleep(PAUSE_MS);
          params.set('offset', String(page * PAGE_SIZE));
        }
        let res: { data?: FreehireJob[]; meta?: { total?: number } };
        try {
          res = await getJson(`${BASE}/api/v1/agent/jobs/search?${params}`);
        } catch (e) {
          if (!stopped) failed = e as Error;
          stopped ||= !badRequest(e);
          console.warn(`freehire: "${q}" failed (${(e as Error).message}); ${stopped ? 'no more requests this run' : 'search left out'}`);
          break;
        }
        const data = res.data ?? [];
        for (const j of data) if (!jobs.has(j.public_slug) && !leftOut.includes(j.source ?? '')) jobs.set(j.public_slug, toRawJob(j));
        if (!morePages(data.length, page, res.meta?.total)) break;
      }
    }
  };
  const waiting = [...SCOPES];
  const worker = async (): Promise<void> => {
    for (let scope = waiting.shift(); scope; scope = waiting.shift()) await search(scope);
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  if (failed && !jobs.size) throw failed;
  return [...jobs.values()];
}
