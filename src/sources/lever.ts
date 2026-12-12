import { getJson } from '../http.ts';
import { htmlToText, unique } from '../text.ts';
import type { Company, RawJob } from '../types.ts';

interface LeverJob {
  id: string;
  text: string;
  hostedUrl: string;
  createdAt?: number;
  workplaceType?: string;
  country?: string;
  categories?: { location?: string; allLocations?: string[] };
  descriptionPlain?: string;
  description?: string;
  lists?: { text: string; content: string }[];
  additionalPlain?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

// Public Postings API: https://github.com/lever/postings-api
export async function fetchLever(c: Company): Promise<RawJob[]> {
  const host = c.region === 'eu' ? 'api.eu.lever.co' : 'api.lever.co';
  const jobs = await getJson<LeverJob[]>(`https://${host}/v0/postings/${c.token}?mode=json`);
  return jobs.map((j) => {
    const s = j.salaryRange;
    return {
      source: 'lever',
      externalId: `${c.token}:${j.id}`,
      company: c.name,
      title: j.text.trim(),
      location: unique([j.categories?.location, ...(j.categories?.allLocations ?? []), j.country]).join(' / '),
      // "unspecified" says nothing: not a sign of on-site work.
      remote: j.workplaceType && j.workplaceType !== 'unspecified' ? j.workplaceType === 'remote' : null,
      url: j.hostedUrl,
      description: [
        j.descriptionPlain ?? htmlToText(j.description ?? ''),
        ...(j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`),
        j.additionalPlain ?? '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      salary: s?.min ? `${s.min}-${s.max ?? ''} ${s.currency ?? ''} ${s.interval ?? ''}`.trim() : null,
      postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : null,
    };
  });
}
