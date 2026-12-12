import { getJson } from '../http.ts';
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
  description?: string;
  work_mode?: 'remote' | 'hybrid' | 'onsite';
  /** ISO 3166 alpha-2, lowercase: where freehire resolved the posting to be open. */
  countries?: string[];
  posted_at?: string | null;
  enrichment?: { salary_min?: number; salary_max?: number; salary_currency?: string };
}

const BASE = 'https://freehire.me';
// Searches from config.json's `freehireSearches`, at most MAX_QUERIES, one page each: a request returns the full
// descriptions of PAGE_SIZE postings, open to Turkey, from the last MAX_DAYS days.
const MAX_QUERIES = 6;
const PAGE_SIZE = 50;
const MAX_DAYS = 30;

function salary(e: FreehireJob['enrichment']): string | null {
  if (!e?.salary_min && !e?.salary_max) return null;
  const range = [e.salary_min, e.salary_max].filter(Boolean).join('–');
  return e.salary_currency ? `${range} ${e.salary_currency}` : range;
}

/**
 * A posting open to many countries lists them all; the location names Turkey instead, so triage reads no list. The list is
 * freehire's own reading of the posting, not the employer's word, and the location says so: worded as a plain fact, a check
 * once took it for the employer's word.
 */
function location(j: FreehireJob): string {
  const countries = j.countries ?? [];
  const loc = (j.location ?? '').trim();
  if (countries.length <= 1 || !countries.includes('tr')) return loc;
  const short = loc.length > 80 ? `${loc.slice(0, 77)}…` : loc;
  return `${short || 'Remote'}; freehire's guess: Turkey and ${countries.length - 1} other countries`;
}

export function toRawJob(j: FreehireJob): RawJob {
  return {
    source: 'freehire',
    externalId: j.public_slug,
    company: j.company,
    title: j.title,
    location: location(j),
    remote: j.work_mode ? j.work_mode === 'remote' : null,
    url: j.url || `${BASE}/jobs/${j.public_slug}`,
    description: htmlToText(j.description ?? ''),
    salary: salary(j.enrichment),
    postedAt: toIso(j.posted_at),
  };
}

// Public API, no key: https://freehire.me (open-source aggregator of ~50 ATS platforms).
// Terms: without an API plan, for personal and non-commercial use; robots.txt disallows /api/v1/go/, never requested.
export async function fetchFreehire(config: Config): Promise<RawJob[]> {
  const jobs = new Map<string, RawJob>();
  for (const q of (config.freehireSearches ?? []).slice(0, MAX_QUERIES)) {
    const params = new URLSearchParams({
      q,
      countries: 'tr',
      posted_within_days: String(MAX_DAYS),
      limit: String(PAGE_SIZE),
      offset: '0',
      description_format: 'html',
    });
    const res = await getJson<{ data: FreehireJob[] }>(`${BASE}/api/v1/agent/jobs/search?${params}`);
    for (const j of res.data ?? []) if (!jobs.has(j.public_slug)) jobs.set(j.public_slug, toRawJob(j));
  }
  return [...jobs.values()];
}
