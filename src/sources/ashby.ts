import { getJson } from '../http.ts';
import { htmlToText, toIso, unique } from '../text.ts';
import type { Company, RawJob } from '../types.ts';

interface AshbyJob {
  id: string;
  title: string;
  jobUrl: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  isRemote?: boolean;
  workplaceType?: string;
  isListed?: boolean;
  publishedAt?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
  compensation?: { compensationTierSummary?: string };
  address?: { postalAddress?: { addressCountry?: string } };
}

// Public Job Posting API: https://developers.ashbyhq.com/docs/public-job-posting-api
export async function fetchAshby(c: Company): Promise<RawJob[]> {
  const data = await getJson<{ jobs: AshbyJob[] }>(
    `https://api.ashbyhq.com/posting-api/job-board/${c.token}?includeCompensation=true`,
  );
  return data.jobs
    .filter((j) => j.isListed !== false)
    .map((j) => ({
      source: 'ashby',
      externalId: `${c.token}:${j.id}`,
      company: c.name,
      title: j.title.trim(),
      location: unique([
        j.location,
        ...(j.secondaryLocations ?? []).map((s) => s.location),
        j.address?.postalAddress?.addressCountry,
      ]).join(' / '),
      remote: j.isRemote ?? (j.workplaceType ? j.workplaceType.toLowerCase() === 'remote' : null),
      url: j.jobUrl,
      description: j.descriptionPlain ?? htmlToText(j.descriptionHtml ?? ''),
      salary: j.compensation?.compensationTierSummary ?? null,
      postedAt: toIso(j.publishedAt),
    }));
}
