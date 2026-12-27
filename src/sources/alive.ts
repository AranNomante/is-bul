import { htmlToText } from '../text.ts';
import { parseKariyerDetail } from './kariyer.ts';

export type Liveness = 'open' | 'closed' | 'unknown';

export interface Alive {
  state: Liveness;
  reason: string;
}

interface StoredJob {
  id: string;
  source: string;
  url: string;
}

/**
 * The one request that tells whether a stored posting is still open, or null for a source without a closed signal:
 * HN comments stay up after the job is filled, and Remotive and Remote OK serve only their whole feed, which `fetch` rations.
 */
export function aliveRequest(job: StoredJob): { url: string; accept: string } | null {
  const [, a, b] = job.id.split(':');
  const json = 'application/json';
  switch (job.source) {
    // Job Board API, one job: 404 once it is taken down.
    case 'greenhouse':
      return { url: `https://boards-api.greenhouse.io/v1/boards/${a}/jobs/${b}`, accept: json };
    // Postings API, one posting: 404 once it is taken down. EU boards answer on their own host.
    case 'lever':
      return { url: `https://${new URL(job.url).host === 'jobs.eu.lever.co' ? 'api.eu.lever.co' : 'api.lever.co'}/v0/postings/${a}/${b}`, accept: json };
    // The public API has no single-job endpoint: the board, as `fetch` reads it.
    case 'ashby':
      return { url: `https://api.ashbyhq.com/posting-api/job-board/${a}`, accept: json };
    // Single-job endpoint (https://himalayas.app/docs/remote-jobs-api): 410 once the job closes, 404 when there is none.
    case 'himalayas':
      return { url: `https://himalayas.app/jobs/api/companies/${a}/jobs/${b}`, accept: json };
    // The detail page `fetch` reads; robots.txt allows /is-ilani.
    case 'kariyer':
      return { url: job.url, accept: 'text/html' };
    // One job by its slug: still served once closed, with closed_at set; 404 once removed.
    case 'freehire':
      return { url: `https://freehire.me/api/v1/jobs/${a}`, accept: json };
    default:
      return null;
  }
}

/**
 * The posting an employer link leads to on a Greenhouse or Ashby board, for `aliveRequest`; null for any other page. Their APIs
 * are the surer answer: of 74 stored links (2026-12-17) the page missed 3 of the 7 closed ones (Greenhouse redirects those to
 * the board) and answered 404 for 3 that were open.
 */
export function boardJob(url: string): StoredJob | null {
  const [, board, id] = url.match(/^https:\/\/(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\/([^/]+)\/jobs\/(\d+)/) ?? [];
  if (id) return { id: `greenhouse:${board}:${id}`, source: 'greenhouse', url };
  const [, org, job] = url.match(/^https:\/\/jobs\.ashbyhq\.com\/([^/]+)\/([0-9a-f-]{36})/) ?? [];
  return job ? { id: `ashby:${org}:${job}`, source: 'ashby', url } : null;
}

/** The note `alive` leaves on a posting that is gone from its board (the reasons below, after "<date> closed: "). */
export const GONE_NOTE = /^\S+ closed: (?:HTTP (?:404|410) from|no longer on the Ashby board)/;

/** kariyer.net's notice on a posting the employer took down ("İlan yayından kaldırılmıştır"). */
const KARIYER_CLOSED = /yayından kaldırılmıştır/i;

/** Reads the answer to `aliveRequest`: only a clear signal says closed, anything unexpected is unknown. */
export function judgeAlive(job: StoredJob, status: number, body: string): Alive {
  if (status === 403 || status === 429) return { state: 'unknown', reason: `HTTP ${status}: refused, or still rate-limited after retries (a bot check?); wait` };
  if (status === 404 || status === 410) return { state: 'closed', reason: `HTTP ${status} from ${job.source}` };
  if (status !== 200) return { state: 'unknown', reason: `HTTP ${status} from ${job.source}` };
  if (job.source === 'kariyer') {
    if (KARIYER_CLOSED.test(htmlToText(body))) return { state: 'closed', reason: 'kariyer.net says the posting was taken down' };
    if (parseKariyerDetail(body).description) return { state: 'open', reason: 'kariyer.net shows the posting' };
    return { state: 'unknown', reason: 'no posting text on the kariyer.net page (layout changed, or a bot check)' };
  }
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { state: 'unknown', reason: `${job.source} answered with something other than JSON` };
  }
  if (!data || typeof data !== 'object') return { state: 'unknown', reason: `unexpected answer from ${job.source}` };
  if (job.source === 'ashby') {
    const jobs = (data as { jobs?: unknown }).jobs;
    if (!Array.isArray(jobs)) return { state: 'unknown', reason: 'unexpected answer from ashby' };
    const id = job.id.split(':').pop();
    // `fetch` leaves out unlisted jobs too.
    return (jobs as { id?: string; isListed?: boolean }[]).some((j) => j.id === id && j.isListed !== false)
      ? { state: 'open', reason: 'on the Ashby board' }
      : { state: 'closed', reason: 'no longer on the Ashby board' };
  }
  if (job.source === 'freehire') {
    const closed = (data as { data?: { closed_at?: string | null } }).data?.closed_at;
    if (closed) return { state: 'closed', reason: `freehire marks it closed (${closed.slice(0, 10)})` };
  }
  return { state: 'open', reason: `${job.source} still lists it` };
}
