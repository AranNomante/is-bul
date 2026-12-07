const HEADERS = { 'User-Agent': 'is-bul/0.1 (personal job search)', Accept: 'application/json' };

export async function getJson<T>(url: string): Promise<T> {
  const get = () => fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  // One retry on a network failure: some hosts (Lever's API) often time out while connecting on the first try.
  const res = await get().catch(get);
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return (await res.json()) as T;
}

/** An HTML page, for sources without a JSON API. */
export async function getText(url: string): Promise<string> {
  const get = () => fetch(url, { headers: { ...HEADERS, Accept: 'text/html' }, signal: AbortSignal.timeout(30_000) });
  const res = await get().catch(get);
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.text();
}
