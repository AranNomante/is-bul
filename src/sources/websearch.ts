import type { RawJob } from '../types.ts';

/**
 * Search results the `web-posting-search` agent writes and `websearch-save` reads: postings on boards without an adapter,
 * found with `site:` queries. Only ATS-hosted posting pages and companies' own career pages are stored. The code never
 * fetches these URLs; it judges each one by its shape, and the agent returns only results whose snippet shows one posting.
 */
export interface WebResult {
  company: string;
  title: string;
  url: string;
  /** As the snippet gives it; '' when it names none (the pre-filter then needs `remote`). */
  location: string;
  /** The search result's text: the evidence that the URL is one posting, stored as its description. */
  snippet: string;
  remote?: boolean | null;
  /** ISO 8601, only when the snippet shows when it was posted. */
  postedAt?: string | null;
  /** The query that found it. */
  query?: string;
}

const FIELDS = new Set(['company', 'title', 'url', 'location', 'snippet', 'remote', 'postedAt', 'query']);

// LinkedIn, Indeed and Glassdoor are left out until the owner decides on them: their terms and robots rules were not
// checked for this use, and none has an adapter. Nothing visits them; a result on them is dropped here.
const UNDECIDED = /(?:^|\.)(?:linkedin|lnkd|indeed|glassdoor)\.[a-z]{2,}(?:\.[a-z]{2,})?$/;
// Job boards and link shorteners: not the company's own page. kariyer.net, Himalayas, Remotive, Remote OK and HN have adapters.
const NOT_OWN = [
  'kariyer.net', 'secretcv.com', 'yenibiris.com', 'eleman.net', 'remoteok.com', 'remoteok.io', 'remotive.com', 'himalayas.app',
  'weworkremotely.com', 'wellfound.com', 'angel.co', 'ziprecruiter.com', 'monster.com', 'simplyhired.com', 'builtin.com',
  'welcometothejungle.com', 'otta.com', 'jooble.org', 'talent.com', 'careerjet.com', 'adzuna.com', 'jobicy.com',
  'workingnomads.com', 'ycombinator.com', 'workatastartup.com', 'bit.ly', 't.co', 'tinyurl.com', 'goo.gl',
];

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// ATS hosts, each with the path of one posting; any other path on them is a board, search or apply-form page.
const ATS: [RegExp, RegExp][] = [
  [/^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/, /^\/[\w-]+\/jobs\/\d+$/],
  [/^jobs(?:\.eu)?\.lever\.co$/, new RegExp(`^/[\\w.-]+/${UUID}$`)],
  [/^jobs\.ashbyhq\.com$/, new RegExp(`^/[^/]+/${UUID}$`)],
  [/^[\w-]+\.recruitee\.com$/, /^\/o\/[\w-]+$/],
  [/^apply\.workable\.com$/, /^\/[\w-]+\/j\/[0-9a-f]{6,}$/i],
  [/^jobs\.smartrecruiters\.com$/, /^\/[\w-]+\/\d{6,}[\w-]*$/],
  [/^[\w-]+\.teamtailor\.com$/, /^\/jobs\/\d+[\w-]*$/],
  [/^[\w-]+\.jobs\.personio\.(?:de|com)$/, /^\/job\/\d+$/],
  [/^[\w-]+\.breezy\.hr$/, /^\/p\/[\w-]+$/],
  [/^[\w-]+\.bamboohr\.com$/, /^\/careers\/\d+$/],
  [/^[\w-]+\.wd\d+\.myworkdayjobs\.com$/, /^\/(?:[\w-]+\/)*job\/(?:[^/]+\/)*[^/]*_[\w-]*\d[\w-]*$/],
];

// A company's own career pages: a careers segment in the path, or a careers host, then one posting.
const CAREER_SEGMENT = /^(?:careers?|jobs?|job-openings|positions?|openings?|vacanc(?:y|ies)|opportunities|join-us|work-with-us|kariyer|is-ilanlari|acik-pozisyonlar)$/;
const CAREER_HOST = /^(?:careers?|jobs?|kariyer|join|work)\./;
// The last segment of a list page ("/careers/all", "/jobs/search").
const LIST_SEGMENT = /^(?:search|results?|all|list|index|departments?|teams?|locations?|categories|category|remote|page|filter)$/;
// Query parameters of a search or list page.
const SEARCH_PARAMS = ['q', 'query', 'keyword', 'keywords', 'search', 's', 'k', 'kw', 'location', 'l', 'page', 'department', 'team', 'category', 'filter'];

/** A path segment that names one posting: an id of 3+ digits, a UUID, or a slug of 3+ words ("senior-backend-engineer"). */
function namesPosting(segment: string): boolean {
  return /\d{3,}/.test(segment) || new RegExp(UUID).test(segment) || segment.split(/[-_]/).filter((w) => /\p{L}/u.test(w)).length >= 3;
}

/**
 * The URL to store when `raw` is one posting on an ATS host or a company's own career page, tracking parameters dropped;
 * otherwise why not. Judged by the URL's shape alone, never by fetching it.
 */
export function postingUrl(raw: string): { url: string } | { problem: string } {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { problem: 'not a URL' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { problem: 'not a web address' };
  const host = u.hostname.toLowerCase();
  if (UNDECIDED.test(host)) return { problem: `${host}: LinkedIn, Indeed and Glassdoor need a separate owner decision` };
  if (NOT_OWN.some((d) => host === d || host.endsWith(`.${d}`))) return { problem: `${host}: a job board or shortened link, not the company's own page` };
  const path = u.pathname.replace(/\/+$/, '');
  const ats = ATS.find(([h]) => h.test(host));
  if (ats) {
    return ats[1].test(path) ? { url: `${u.origin}${path}` } : { problem: `${host}: an ATS page that is not one posting` };
  }
  // A Greenhouse posting embedded in a company's own site.
  const ghJid = u.searchParams.get('gh_jid');
  if (ghJid && /^\d+$/.test(ghJid)) return { url: `${u.origin}${path}?gh_jid=${ghJid}` };
  if (SEARCH_PARAMS.some((p) => u.searchParams.has(p))) return { problem: `${host}: a search page` };
  const segments = path.toLowerCase().split('/').filter(Boolean);
  const i = segments.findIndex((s) => CAREER_SEGMENT.test(s));
  const after = CAREER_HOST.test(host) ? segments : i >= 0 ? segments.slice(i + 1) : [];
  const last = after.at(-1);
  if (!last || LIST_SEGMENT.test(last) || !after.some(namesPosting)) return { problem: `${host}: not one posting on a career page` };
  return { url: `${u.origin}${path}` };
}

/** A stable id from the stored URL; readable, and safe in an `out/<id>/` folder name. */
function externalId(url: string): string {
  const u = new URL(url);
  return `${u.hostname}${u.pathname}${u.search}`.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
}

function problem(v: unknown): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'not an object';
  const r = v as Record<string, unknown>;
  const unknown = Object.keys(r).filter((k) => !FIELDS.has(k));
  if (unknown.length) return `unknown field(s): ${unknown.join(', ')}`;
  for (const k of ['company', 'title', 'url', 'snippet'] as const) {
    if (typeof r[k] !== 'string' || !r[k].trim()) return `${k} must be a non-empty string`;
  }
  if (typeof r.location !== 'string') return 'location must be a string';
  if (r.remote !== undefined && r.remote !== null && typeof r.remote !== 'boolean') return 'remote must be true, false or null';
  if (r.postedAt !== undefined && r.postedAt !== null && (typeof r.postedAt !== 'string' || !Number.isFinite(Date.parse(r.postedAt)))) {
    return 'postedAt must be an ISO 8601 date or null';
  }
  if (r.query !== undefined && typeof r.query !== 'string') return 'query must be a string';
  return null;
}

/** Postings from the agent's results, each with source `websearch`, and why the others were left out. */
export function parseWebResults(items: unknown[]): { jobs: RawJob[]; rejected: string[] } {
  const jobs: RawJob[] = [];
  const rejected: string[] = [];
  items.forEach((item, i) => {
    const bad = problem(item);
    const r = item as WebResult;
    const label = `#${i}${bad ? '' : ` ${r.company} - ${r.title}`}`;
    if (bad) {
      rejected.push(`${label}: ${bad}`);
      return;
    }
    const checked = postingUrl(r.url.trim());
    if ('problem' in checked) {
      rejected.push(`${label}: ${checked.problem}`);
      return;
    }
    jobs.push({
      source: 'websearch',
      externalId: externalId(checked.url),
      company: r.company.trim(),
      title: r.title.trim(),
      location: r.location.trim(),
      remote: r.remote ?? null,
      url: checked.url,
      description: r.snippet.trim(),
      salary: null,
      postedAt: r.postedAt ? new Date(r.postedAt).toISOString() : null,
    });
  });
  return { jobs, rejected };
}
