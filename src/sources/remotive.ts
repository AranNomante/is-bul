import { getJson } from '../http.ts';
import { htmlToText, toIso } from '../text.ts';
import type { RawJob } from '../types.ts';

interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

// Terms: link back to the Remotive URL, name Remotive as the source, fetch at most ~4 times a day.
export async function fetchRemotive(): Promise<RawJob[]> {
  const data = await getJson<{ jobs: RemotiveJob[] }>('https://remotive.com/api/remote-jobs');
  return data.jobs.map((j) => ({
    source: 'remotive',
    externalId: String(j.id),
    company: j.company_name.trim(),
    title: j.title.trim(),
    location: j.candidate_required_location ?? '',
    remote: true,
    url: j.url,
    description: htmlToText(j.description ?? ''),
    salary: j.salary || null,
    postedAt: toIso(j.publication_date),
  }));
}
