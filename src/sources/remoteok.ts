import { getJson } from '../http.ts';
import { fixMojibake, htmlToText, toIso } from '../text.ts';
import type { RawJob } from '../types.ts';

interface RemoteOkItem {
  id?: string;
  legal?: string;
  date?: string;
  company?: string;
  position?: string;
  description?: string;
  location?: string;
  salary_min?: number;
  salary_max?: number;
  url?: string;
}

// Terms: link back to the Remote OK URL and name Remote OK as the source.
// The feed's text arrives as UTF-8 that was decoded as Latin-1, hence fixMojibake.
export async function fetchRemoteOk(): Promise<RawJob[]> {
  const items = await getJson<RemoteOkItem[]>('https://remoteok.com/api');
  return items
    .filter((j) => j.id && j.url && !j.legal)
    .map((j) => ({
      source: 'remoteok',
      externalId: String(j.id),
      company: fixMojibake(j.company ?? '').trim(),
      title: fixMojibake(j.position ?? '').trim(),
      location: fixMojibake(j.location ?? ''),
      remote: true,
      url: j.url ?? '',
      description: htmlToText(fixMojibake(j.description ?? '')),
      salary: j.salary_min ? `${j.salary_min}-${j.salary_max ?? ''} USD` : null,
      postedAt: toIso(j.date),
    }));
}
