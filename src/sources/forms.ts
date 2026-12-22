import { getJson, getText } from '../http.ts';
import { needsForeignPermit } from '../filter.ts';
import { decodeEntities, htmlToText } from '../text.ts';
import type { FormQuestion } from './greenhouse.ts';

/**
 * Sources whose apply button needs a sign-in or leads through a redirect the tool may not request (Himalayas, LinkedIn,
 * freehire's `/api/v1/go/`): unless the posting has an `apply_url`, the owner opens it and pastes the real application link, or
 * says it is the site's own quick apply. Nothing browses or searches for them (owner decision 2026-12-15).
 */
export const OWNER_LINK_SOURCES = ['himalayas', 'linkedin', 'freehire'];

/** The ATS forms `form` reads in code: Greenhouse's Job Board API, Lever's apply page and Recruitee's public careers API. */
export type FormHost = 'greenhouse' | 'lever' | 'recruitee';

export function formHost(url: string): FormHost | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (/^(job-boards|boards)\.(eu\.)?greenhouse\.io$/.test(u.hostname) && /^\/[^/]+\/jobs\/\d+/.test(u.pathname)) return 'greenhouse';
  if (/^jobs\.(eu\.)?lever\.co$/.test(u.hostname) && u.pathname.split('/').filter(Boolean).length >= 2) return 'lever';
  if (/^[a-z0-9-]+\.recruitee\.com$/.test(u.hostname) && /^\/o\/[^/]+/.test(u.pathname)) return 'recruitee';
  return null;
}

// Boards that keep the form on a page of its own, each tried on a real posting (2026-12-17). Elsewhere the posting's page holds
// the form or opens it with a button.
const FORM_PAGE: [RegExp, string][] = [
  [/^https:\/\/jobs\.ashbyhq\.com\/[^/]+\/[^/]+$/, '/application'],
  [/^https:\/\/www\.careers-page\.com\/[^/]+\/job\/[^/]+$/, '/apply'],
  [/^https:\/\/[^/]+\.breezy\.hr\/p\/[^/]+$/, '/apply'],
  [/^https:\/\/[^/]+\.jobs\.personio\.(?:com|de)\/job\/\d+$/, '/apply'],
  [/^https:\/\/apply\.workable\.com\/[^/]+\/j\/[^/]+$/, '/apply/'],
  // Teamtailor, on its own host and on companies' domains.
  [/^https:\/\/[^/]+\/jobs\/\d+$/, '/applications/new'],
];

/** Where to read a form that has no API: its own page when the board has one, else the posting's link as it is. */
export function formPage(url: string): string {
  const page = url.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const end = FORM_PAGE.find(([re]) => re.test(page))?.[1];
  return end ? page + end : url;
}

// A video answer, required or not: a field for one, or a request to record or share one. Work with video does not count.
const VIDEO =
  /\b(?:record|upload|submit|share|send|attach|include|make|film)\b[^.?!\n]{0,60}\bvideo\b|\bvideo\b[^.?!\n]{0,20}\b(?:introduction|intro|answer|response|message|pitch|recording|link|url|upload)\b|\bloom\b/i;

export const videoQuestion = (questions: FormQuestion[]): FormQuestion | undefined =>
  questions.find((q) => q.type.includes('video') || (q.type.includes('file') && /\bvideo\b/i.test(q.label)) || VIDEO.test(`${q.label}\n${q.description ?? ''}`));

/** A required question that only someone with a permit or residence in another country can answer yes to. */
export const permitQuestion = (questions: FormQuestion[]): FormQuestion | undefined =>
  questions.find((q) => q.required && needsForeignPermit(q.label));

// Labels of the fields every form has, which the CV and config.json's contact answer.
const STANDARD_FIELD =
  /^(?:(?:your|full|first|last|legal|preferred|given|family|middle|current|personal|other) )*(?:name|e-?mail(?: address)?|(?:mobile |tele)?phone(?: number)?|resume(?:\/cv)?|cv(?:\/resume)?|cover letter|(?:linkedin|github|twitter|portfolio)(?: profile)?(?: url)?|website(?: url)?|location(?: \(city\))?|city|country|company|additional information)$/;

/** The questions someone has to write an answer to: not the usual fields, uploads, notices or voluntary surveys. */
export const openQuestions = (questions: FormQuestion[]): FormQuestion[] =>
  questions.filter((q) => !q.voluntary && q.type !== 'info' && !q.type.includes('file') && !STANDARD_FIELD.test(q.label.toLowerCase().replace(/[*:?]/g, '').trim()));

const text = (html: string): string => htmlToText(html).replace(/✱/g, '').replace(/\s+/g, ' ').trim();

/** A list longer than this (a dropdown of every university, say) is left out: it would only cost the tailor tokens. */
const MAX_OPTIONS = 50;
const choices = (options: string[]): Pick<FormQuestion, 'options' | 'description'> =>
  !options.length ? {} : options.length > MAX_OPTIONS ? { description: `${options.length} options, too many to list: pick in the form` } : { options };

interface LeverCardField {
  type: string;
  text?: string;
  description?: string;
  required?: boolean;
  options?: { text: string }[];
}

/**
 * The questions of a Lever apply page (`<posting>/apply`), from its server-rendered HTML: the standard fields, the custom
 * question cards (each carries its JSON template in a hidden input), the "Additional information" box and any EEO survey.
 */
export function parseLeverForm(html: string): FormQuestion[] {
  const out: FormQuestion[] = [];
  for (const li of html.match(/<li class="application-question(?![^"]*custom-question)[^"]*"[\s\S]*?<\/li>/g) ?? []) {
    const label = li.match(/class="application-label[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1];
    if (!label) continue;
    const type = /class="application-question[^"]*\bresume\b/.test(li) || /type="file"/.test(li)
      ? 'file'
      : /<textarea/.test(li)
        ? 'textarea'
        : /<select/.test(li)
          ? 'select'
          : 'text';
    out.push({ label: text(label), required: /class="required"/.test(label), type });
  }
  for (const input of html.match(/<input[^>]*\[baseTemplate\][^>]*>/g) ?? []) {
    const value = input.match(/value="([^"]*)"/)?.[1];
    if (!value) continue;
    const card = JSON.parse(decodeEntities(value)) as { fields?: LeverCardField[] };
    for (const f of card.fields ?? []) {
      // A field with no text holds no question (an instructions block, say).
      if (!f.text?.trim()) continue;
      out.push({
        label: f.text.trim(),
        required: Boolean(f.required),
        type: f.type,
        ...(f.description ? { description: f.description.trim() } : {}),
        ...choices((f.options ?? []).map((o) => o.text)),
      });
    }
  }
  const comments = html.match(/<textarea[^>]*name="comments"[^>]*>/)?.[0];
  if (comments) {
    const hint = comments.match(/placeholder="([^"]*)"/)?.[1];
    out.push({ label: 'Additional information', required: false, type: 'textarea', ...(hint ? { description: decodeEntities(hint) } : {}) });
  }
  for (const [, name] of html.matchAll(/<select[^>]*name="eeo\[([^\]]+)\]"/g)) {
    out.push({ label: `EEO survey: ${name}`, required: false, type: 'select', voluntary: true });
  }
  return out;
}

/** The apply page is plain HTML; robots.txt allows every path to `User-agent: *` (checked 2026-12-15). */
export async function fetchLeverQuestions(url: string): Promise<{ formUrl: string; questions: FormQuestion[] }> {
  const u = new URL(url);
  const [company, id] = u.pathname.split('/').filter(Boolean);
  const formUrl = `${u.origin}/${company}/${id}/apply`;
  return { formUrl, questions: parseLeverForm(await getText(formUrl)) };
}

type Option = 'required' | 'optional' | 'off';
export interface RecruiteeOffer {
  slug?: string;
  options_cv?: Option;
  options_cover_letter?: Option;
  options_phone?: Option;
  options_photo?: Option;
  locations_question?: string | null;
  locations_question_required?: boolean;
  locations_question_type?: string;
  locations?: { name?: string; city?: string }[];
  open_questions?: { body: string; kind: string; required: boolean; open_question_options?: { body: string }[] }[];
}

/** A Recruitee offer's form: the built-in fields its options switch on, then its own questions in order. */
export function recruiteeQuestions(o: RecruiteeOffer): FormQuestion[] {
  const out: FormQuestion[] = [
    { label: 'Full name', required: true, type: 'text' },
    { label: 'Email', required: true, type: 'text' },
  ];
  const builtIn: [Option | undefined, string, string][] = [
    [o.options_phone, 'Phone', 'text'],
    [o.options_photo, 'Photo', 'file'],
    [o.options_cv, 'CV', 'file'],
    [o.options_cover_letter, 'Cover letter', 'file'],
  ];
  for (const [opt, label, type] of builtIn) if (opt && opt !== 'off') out.push({ label, required: opt === 'required', type });
  if (o.locations_question) {
    const options = (o.locations ?? []).map((l) => l.name ?? l.city ?? '').filter(Boolean);
    out.push({
      label: o.locations_question,
      required: Boolean(o.locations_question_required),
      type: o.locations_question_type ?? 'single_choice',
      ...choices(options),
    });
  }
  for (const q of o.open_questions ?? []) {
    // An infobox is no question: it is text shown between them, such as who is eligible.
    if (q.kind === 'infobox') {
      out.push({ label: 'Information', required: false, type: 'info', description: text(q.body) });
      continue;
    }
    const options = (q.open_question_options ?? []).map((x) => text(x.body));
    out.push({ label: text(q.body), required: q.required, type: q.kind, ...choices(options) });
  }
  return out;
}

/**
 * Recruitee's public careers site API (no key): `https://<company>.recruitee.com/api/offers/<slug>`. It takes the offer's id
 * too, but the offer's page goes by its slug only.
 */
export async function fetchRecruiteeQuestions(url: string): Promise<{ formUrl: string; questions: FormQuestion[] }> {
  const u = new URL(url);
  const ref = u.pathname.split('/')[2] as string;
  const { offer } = await getJson<{ offer: RecruiteeOffer }>(`${u.origin}/api/offers/${ref}`);
  return { formUrl: `${u.origin}/o/${offer.slug ?? ref}/c/new`, questions: recruiteeQuestions(offer) };
}
