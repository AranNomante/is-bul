import type { FormQuestion } from './sources/greenhouse.ts';
import { openQuestions, permitQuestion, videoQuestion } from './sources/forms.ts';

/** `data/tmp/apply-form-<id>.txt`, a form read in the browser: the line that says it asks for nothing beyond the usual fields. */
export const USUAL_FIELDS = 'Only the usual fields';

/** What is known of a posting's form: its questions, its text from the browser, or why there is none yet (`company`: applications go to an address nobody has looked for). */
export type FormRead = { questions: FormQuestion[] } | { text: string } | 'unread' | 'owner link' | 'company';

export interface Picked {
  /** Hidden text or lines addressed to an AI: no agent reads it before the owner's yes. */
  flagged: boolean;
  closed: boolean;
  form: FormRead;
  /** The posting gives applicants an address, so an email goes with the application. */
  hiringEmail: boolean;
  /** What an earlier run left in its folder, maybe with the owner's edits: `form.md`, and for which form, and `email.md`. */
  answers: 'none' | 'this form' | 'another form';
  emailWritten: boolean;
}

export interface Next {
  /** Out of the round, by the reason `status ... skipped --note` takes, or `closed`. */
  out?: 'closed' | 'video' | 'permit';
  step?: 'browser' | 'owner link' | 'company' | 'yes to the flag' | 'answered' | 'another form' | 'answers' | 'ready';
  /** Lines of a form read in the browser that may ask for a video or a permit abroad: page text, so someone has to look. */
  look: string[];
}

const short = (s: string): string => (s.length > 160 ? `${s.slice(0, 157)}...` : s);

/** What `/apply` does next with one picked posting. */
export function nextStep(p: Picked, rules: { skipVideo?: boolean; skipPermit?: boolean; tailor?: boolean }): Next {
  if (p.closed) return { out: 'closed', look: [] };
  let open = true;
  let look: string[] = [];
  if (typeof p.form === 'object') {
    if ('questions' in p.form) {
      const video = videoQuestion(p.form.questions);
      const permit = permitQuestion(p.form.questions);
      if (video && rules.skipVideo) return { out: 'video', look };
      if (permit && rules.skipPermit) return { out: 'permit', look };
      look = [video, permit].flatMap((q) => (q ? [short(q.label)] : []));
      open = openQuestions(p.form.questions).length > 0;
    } else {
      const lines = p.form.text.split('\n').map((label) => ({ label: label.trim(), required: true, type: 'text' }));
      look = lines.filter((l) => videoQuestion([l]) || permitQuestion([l])).map((l) => short(l.label));
      // `company-contact` found no address: the owner applies on kariyer.net, which asks for nothing written.
      open = !p.form.text.includes(USUAL_FIELDS) && !p.form.text.startsWith('No email found');
    }
  }
  if (p.form === 'owner link') return { step: 'owner link', look };
  if (p.form === 'unread') return { step: 'browser', look };
  if (p.form === 'company') return { step: p.flagged ? 'yes to the flag' : 'company', look };
  if (!open && !p.hiringEmail && !rules.tailor) return { step: 'ready', look };
  if (!rules.tailor) {
    const emailOnly = !open || (typeof p.form === 'object' && 'text' in p.form && p.form.text.startsWith('Apply by email'));
    if (emailOnly ? p.emailWritten : p.answers === 'this form') return { step: 'answered', look };
    if (!emailOnly && p.answers === 'another form') return { step: 'another form', look };
  }
  return { step: p.flagged ? 'yes to the flag' : 'answers', look };
}

/** Postings one `cv-tailor` run writes the answers for. */
const PER_AGENT = 5;

/** The prompts for `cv-tailor`, ready to pass on as they are. */
export function answerPrompts(postings: { fid: string; formFile: string }[]): string[] {
  const line = (p: { fid: string; formFile: string }) => `Posting: data/tmp/apply-${p.fid}.json. Form: ${p.formFile}. Output folder: out/${p.fid}.`;
  return Array.from({ length: Math.ceil(postings.length / PER_AGENT) }, (_, i) =>
    ['CV: general. CV text: none. Reply: short.', ...postings.slice(i * PER_AGENT, (i + 1) * PER_AGENT).map(line)].join('\n'),
  );
}
