import { setTimeout as sleep } from 'node:timers/promises';

// The usual form of a crawler's user agent: it names the tool and its purpose, and never claims to be a browser.
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; is-bul/0.1; personal job search)',
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9,tr;q=0.8',
};

/** Retries after a 429 or a 5xx, waiting 1, 2, 4 and 8 s (plus up to 0.5 s), or what Retry-After asks if that is 60 s or less. */
export const MAX_RETRIES = 4;
const MAX_WAIT_MS = 60_000;
export const RETRY_STATUS = (status: number): boolean => status === 429 || status >= 500;

/** How long to wait before retry `attempt` (0-based); null when Retry-After, in seconds or as a date, asks for longer than MAX_WAIT_MS. */
export function retryDelay(attempt: number, retryAfter: string | null, jitter = Math.random(), now = Date.now()): number | null {
  let seconds = retryAfter === null ? NaN : Number(retryAfter);
  if (retryAfter && Number.isNaN(seconds)) seconds = (Date.parse(retryAfter) - now) / 1000;
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000 <= MAX_WAIT_MS ? seconds * 1000 : null;
  return Math.min(1000 * 2 ** attempt, 8000) + Math.floor(jitter * 500);
}

/** The hosts that answered 403, in this run or, as the CLI adds them, to an earlier command: `request` asks them nothing more. */
export const refusedHosts = new Set<string>();

/**
 * One GET, retried with backoff after a 429 or a 5xx (rate limit or a busy server), and once after a network failure:
 * some hosts (Lever's API) often time out while connecting on the first try. A 403 is never retried: kariyer.net's bot
 * check answers with one, and it must not be pushed.
 */
export async function request(url: string, accept: string, wait: (ms: number) => Promise<unknown> = sleep): Promise<Response> {
  const { host } = new URL(url);
  if (refusedHosts.has(host)) return new Response(null, { status: 403 });
  const get = () => fetch(url, { headers: { ...HEADERS, Accept: accept }, signal: AbortSignal.timeout(30_000) });
  for (let attempt = 0; ; attempt++) {
    const res = await get().catch(get);
    if (res.status === 403) refusedHosts.add(host);
    if (!RETRY_STATUS(res.status) || attempt === MAX_RETRIES) return res;
    const delay = retryDelay(attempt, res.headers.get('retry-after'));
    if (delay === null) return res;
    await res.body?.cancel();
    await wait(delay);
  }
}

/** `cause` is the status, so `fetch` can tell a refusal (403) from other failures. */
const failure = (res: Response, url: string): Error => new Error(`HTTP ${res.status} from ${new URL(url).host}`, { cause: res.status });

/** The site turned down this one request (a search it cannot read, say), so the next may still work. */
export const badRequest = (e: unknown): boolean => [400, 404, 422].includes((e as Error).cause as number);

export async function getJson<T>(url: string): Promise<T> {
  const res = await request(url, 'application/json');
  if (!res.ok) throw failure(res, url);
  return (await res.json()) as T;
}

/** The status whatever it is, after the same retries: `alive` reads a 404 as an answer and stops at a refusal. */
export async function getStatus(url: string, accept: string): Promise<{ status: number; body: string }> {
  const res = await request(url, accept);
  return { status: res.status, body: await res.text() };
}

/**
 * `getStatus` for several requests in a row: a host that answered 403, or that still failed after the retries, is asked nothing more,
 * and its later answers are the same. Else each posting on a host that is down waits for all the retries again.
 */
export function statusAsker(get = getStatus): typeof getStatus {
  const failed = new Map<string, number | Error>();
  return async (url, accept) => {
    const { host } = new URL(url);
    const before = failed.get(host);
    if (before instanceof Error) throw before;
    if (before !== undefined) return { status: before, body: '' };
    try {
      const answer = await get(url, accept);
      if (answer.status === 403 || RETRY_STATUS(answer.status)) failed.set(host, answer.status);
      return answer;
    } catch (e) {
      failed.set(host, e as Error);
      throw e;
    }
  };
}

/** `fn` on every item, at most `limit` at a time; the results in the items' order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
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

/** An HTML page, for sources without a JSON API. */
export async function getText(url: string): Promise<string> {
  const res = await request(url, 'text/html');
  if (!res.ok) throw failure(res, url);
  return res.text();
}
