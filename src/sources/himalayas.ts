import { isStale } from '../filter.ts';
import { badRequest, getJson } from '../http.ts';
import { htmlToText } from '../text.ts';
import type { Config, RawJob } from '../types.ts';

interface HimalayasJob {
  title: string;
  companyName: string;
  companySlug: string;
  guid: string;
  applicationLink: string;
  /** Empty means worldwide. */
  locationRestrictions?: string[];
  description?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string | null;
  salaryPeriod?: string | null;
  /** Seconds since 1970. */
  pubDate?: number;
}

// Searches from config.json's `himalayasQueries`, at most MAX_QUERIES, newest first, read page by page until a page is
// short or holds only postings past the pre-filter's age limit, at most MAX_PAGES (keyless calls share one public
// allowance; search results are cached for up to an hour). The board has over 100,000 postings, so it is searched
// rather than read whole.
const MAX_QUERIES = 12;
const MAX_PAGES = 5;
const PAGE_SIZE = 20;

/** Some postings list every country they accept; naming them all would only fill the triage prompt. */
function location(countries: string[]): string {
  if (!countries.length) return 'Worldwide';
  const turkey = countries.find((c) => /^(turkey|türkiye)$/i.test(c));
  return turkey && countries.length > 5 ? `${turkey} and ${countries.length - 1} other countries` : countries.join(' / ');
}

// Public API: https://himalayas.app/docs/remote-jobs-api
// Terms: apply through applicationLink unchanged, name Himalayas as the source, pass the jobs on to no other board.
export async function fetchHimalayas(config: Config): Promise<RawJob[]> {
  const jobs = new Map<string, HimalayasJob>();
  let failed: Error | undefined;
  // A search the site turns down is left out; any other failure ends the run. The postings read so far are kept.
  search: for (const q of config.himalayasQueries.slice(0, MAX_QUERIES)) {
    for (let page = 1; page <= MAX_PAGES; page++) {
      // country=TR keeps postings open to Turkey, worldwide ones included.
      let data: { jobs: HimalayasJob[] };
      try {
        data = await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=TR&sort=recent&page=${page}`);
      } catch (e) {
        failed = e as Error;
        const next = badRequest(e);
        console.warn(`himalayas: "${q}" page ${page} failed (${failed.message}); ${next ? 'search left out' : 'no more requests this run'}`);
        if (next) break;
        break search;
      }
      for (const j of data.jobs) jobs.set(j.guid, j);
      if (data.jobs.length < PAGE_SIZE) break;
      // Sorted newest first: once a whole page is too old, the next ones are too.
      if (data.jobs.every((j) => isStale(j.pubDate ? new Date(j.pubDate * 1000).toISOString() : null))) break;
    }
  }
  if (failed && !jobs.size) throw failed;
  return [...jobs.values()].map((j) => ({
    source: 'himalayas',
    externalId: `${j.companySlug}:${j.guid.split('/').pop()}`,
    company: j.companyName.trim(),
    title: j.title.trim(),
    location: location(j.locationRestrictions ?? []),
    remote: true,
    url: j.applicationLink,
    description: htmlToText(j.description ?? ''),
    salary: j.minSalary ? `${j.minSalary}-${j.maxSalary ?? ''} ${j.currency ?? ''} ${j.salaryPeriod ?? ''}`.trim() : null,
    postedAt: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : null,
  }));
}
