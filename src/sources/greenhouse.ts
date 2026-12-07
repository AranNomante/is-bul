import { getJson } from '../http.ts';
import { htmlToText, toIso } from '../text.ts';
import type { Company, RawJob } from '../types.ts';

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  updated_at?: string;
  first_published?: string;
  location?: { name?: string };
  content?: string;
}

// Public Job Board API: https://developers.greenhouse.io/job-board.html
export async function fetchGreenhouse(c: Company): Promise<RawJob[]> {
  const data = await getJson<{ jobs: GreenhouseJob[] }>(
    `https://boards-api.greenhouse.io/v1/boards/${c.token}/jobs?content=true`,
  );
  return data.jobs.map((j) => ({
    source: 'greenhouse',
    externalId: `${c.token}:${j.id}`,
    company: c.name,
    title: j.title.trim(),
    location: j.location?.name ?? '',
    remote: null,
    url: j.absolute_url,
    description: htmlToText(j.content ?? ''),
    salary: null,
    postedAt: toIso(j.first_published ?? j.updated_at),
  }));
}

interface GreenhouseField {
  name: string;
  type: string;
  values?: { label: string; value: unknown }[];
}
interface GreenhouseQuestion {
  label: string;
  required: boolean | null;
  description?: string | null;
  fields: GreenhouseField[];
}
interface GreenhouseQuestionsJob {
  questions?: GreenhouseQuestion[];
  location_questions?: GreenhouseQuestion[];
  demographic_questions?: { header?: string; questions?: { label: string; required: boolean | null; answer_options?: { label: string }[] }[] } | null;
  compliance?: { type: string; questions?: GreenhouseQuestion[] }[] | null;
}

/** One question of an application form, as `form` stores it for cv-tailor. */
export interface FormQuestion {
  label: string;
  required: boolean;
  /** text, textarea, file, select, multiselect, checkbox, ... as the source names it. */
  type: string;
  options?: string[];
  description?: string;
  /** Voluntary demographic or compliance questions: the owner answers or declines them. */
  voluntary?: boolean;
}

function toQuestion(q: GreenhouseQuestion, voluntary = false): FormQuestion {
  const options = q.fields.flatMap((f) => f.values?.map((v) => v.label) ?? []);
  return {
    label: q.label.trim(),
    required: Boolean(q.required),
    type: q.fields.map((f) => f.type).join('/') || 'unknown',
    ...(options.length ? { options } : {}),
    ...(q.description ? { description: htmlToText(q.description) } : {}),
    ...(voluntary ? { voluntary } : {}),
  };
}

// The same public Job Board API: `?questions=true` adds the application form, no API key.
export async function fetchGreenhouseQuestions(token: string, jobId: string): Promise<FormQuestion[]> {
  const j = await getJson<GreenhouseQuestionsJob>(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs/${jobId}?questions=true`);
  return [
    ...(j.questions ?? []).map((q) => toQuestion(q)),
    ...(j.location_questions ?? []).map((q) => toQuestion(q)),
    ...(j.compliance ?? []).flatMap((c) => (c.questions ?? []).map((q) => toQuestion(q, true))),
    ...(j.demographic_questions?.questions ?? []).map((q) => ({
      label: q.label.trim(),
      required: Boolean(q.required),
      type: 'select',
      ...(q.answer_options?.length ? { options: q.answer_options.map((o) => o.label) } : {}),
      voluntary: true,
    })),
  ];
}
