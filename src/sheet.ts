import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { outdated } from './pdf.ts';
import type { Contact } from './types.ts';

/** A stored posting, for the lines on where to apply. */
export interface SheetJob {
  id: string;
  company: string;
  title: string;
  url: string;
  /** The posting on its employer's own board, when `url` is another site's page for it. */
  apply_url?: string | null;
  /** The form's own page as `/apply` read it, for a posting whose form.md does not name it. */
  form_url?: string;
  status: string;
}

/**
 * Whether a folder without a cover letter means its form asks for none. A general CV from /cv (out/general*) never has one, and
 * an application sent with it and its answers.md may go to a form nobody read.
 */
export function claimsNoLetter(folder: string): boolean {
  const has = (f: string) => existsSync(join(folder, f));
  return has('cv.md') && !has('cover-letter.md') && !has('answers.md') && !basename(folder).startsWith('general');
}

/** The line naming the form's own page, when /tailor or /apply named it ("Form: <url>", "Form adresi: <url>"). */
const FORM_URL = /^[^\n]*\bform\b[^\n:]{0,20}:[*_\s]*<?(https?:\/\/[^\s>)*]+)/im;

/**
 * What the owner needs to apply, from the files in a tailored folder, so a skill shows it without reading each file: where
 * to apply, the files to upload, edit and read as Markdown links (`rel` is the folder's path from the repository root),
 * PDFs missing or older than their Markdown, email.txt, form.md and the "check before sending" part of notes.md. Reads only; `pdf` makes missing files.
 */
export function applySheet(folder: string, rel: string, job?: SheetJob): string[] {
  const files = readdirSync(folder).sort();
  const has = (f: string) => files.includes(f);
  const read = (f: string) => (has(f) ? readFileSync(join(folder, f), 'utf8').trim() : '');
  const links = (names: string[]) => names.map((f) => `[${f}](${rel}/${f})`).join(', ');
  const lines: string[] = [];
  const form = read('form.md');
  const formUrl = form.match(FORM_URL)?.[1] ?? job?.form_url;
  const applyAt = job?.apply_url || job?.url;
  if (job) lines.push(`${job.company} - ${job.title}`, `Apply at: ${applyAt}`);
  if (job && applyAt !== job.url) lines.push(`Found on: ${job.url}`);
  if (formUrl && formUrl !== applyAt) lines.push(`Form: ${formUrl}`);
  lines.push(`Folder: [${rel}/](${rel}/)`);
  const CV = /(^|-)cv\.pdf$/i;
  const LETTER = /cover-letter\.pdf$/i;
  const pdfs = files.filter((f) => f.endsWith('.pdf') && !(CV.test(f) && outdated(folder, 'cv.md', f)) && !(LETTER.test(f) && (!has('cover-letter.md') || outdated(folder, 'cover-letter.md', f))));
  const oldEmail = outdated(folder, 'email.md', 'email.txt');
  const groups: [string, string[]][] = [
    ['Upload', pdfs],
    ['To edit', ['cv.md', 'cover-letter.md', 'email.md'].filter(has)],
    ['To read', ['form.md', 'answers.md', 'notes.md', ...(oldEmail ? [] : ['email.txt'])].filter(has)],
  ];
  for (const [label, names] of groups) if (names.length) lines.push(`${label}: ${links(names)}`);
  const missing = [
    has('cv.md') && !pdfs.some((f) => CV.test(f)) && 'the CV PDF',
    has('cover-letter.md') && !pdfs.some((f) => LETTER.test(f)) && 'the cover letter PDF',
    oldEmail && 'email.txt',
  ].filter(Boolean);
  if (missing.length) lines.push(`Missing or out of date: ${missing.join(', ')}; make them with node src/cli.ts pdf ${job?.id ?? rel}`);
  if (claimsNoLetter(folder)) lines.push('No cover letter: the form does not ask for one');
  const email = oldEmail ? '' : read('email.txt');
  if (email) lines.push('', '--- email.txt, to send from your own mail', email);
  if (form) lines.push('', '--- form.md', form);
  // With form.md, the answers written for this very form come first and are enough.
  const answers = form ? '' : read('answers.md');
  if (answers) lines.push('', '--- answers.md, ready answers for what forms usually ask', answers);
  // cv-tailor writes the notes in the owner's summary language: "Check before sending" or "Göndermeden önce kontrol et".
  const check = read('notes.md')
    .match(/^##+\s*(?:check before sending|göndermeden\b)[^\n]*\n([\s\S]*?)(?=^##?\s|(?![\s\S]))/im)?.[1]
    ?.trim();
  if (check) lines.push('', '--- notes.md, check before sending', check);
  if (job && !['applied', 'interview', 'offer', 'rejected'].includes(job.status)) lines.push('', `After applying: node src/cli.ts status ${job.id} applied`);
  return lines;
}

/**
 * Answers are copied into forms as they stand: contact answers get their values, source notes and owner markers go. A question
 * only the owner can answer keeps an empty answer.
 */
function pasteReady(markdown: string, contact: Contact): string {
  const [first, ...last] = (contact.name ?? '').split(' ');
  const fields: [RegExp, string | undefined][] = [
    [/(?:first|given|name) .*(?:last|family|surname)/i, contact.name],
    [/first name|given name/i, first],
    [/last name|family name|surname/i, last.join(' ')],
    [/e-?mail/i, contact.email],
    [/phone/i, contact.phone],
    [/linked ?in/i, contact.linkedin],
    [/website|portfolio|blog/i, contact.website || contact.github],
    [/github/i, contact.github],
    [/\bname\b/i, contact.name],
  ];
  let heading = '';
  return markdown
    .split('\n')
    .flatMap((raw) => {
      const line = raw.replace(/\**OWNER DECIDES.*$/, '');
      if (line !== raw && !/[\p{L}\p{N}]/u.test(line)) return [];
      if (line.startsWith('#')) heading = line;
      if (/^(Source|How|Add):/.test(line)) return [];
      if (!/from config\.json contact/i.test(line)) return [line];
      return [fields.find(([re]) => re.test(heading))?.[1] || ''];
    })
    .join('\n');
}

// Fields the owner fills without looking, and statements only they can make: no line in the sheet.
const OBVIOUS =
  /^(?:(?:your|full|first|last|legal|preferred|given|family|middle) )*(?:name|surname|e-?mail(?: address)?|(?:mobile |tele)?phone(?: number)?|(?:upload )?(?:your )?(?:resume|cv)(?:\/(?:resume|cv))?)$/i;
const STATEMENT = /\bconsent\b|privacy(?=$| (?:policy|notice|statement|acknowledg))|captcha|human check/i;

/** form.md's questions with their answers, each `###` part as it stands: no intro, no obvious fields, no checks. */
function answerParts(form: string): string[] {
  return form.split(/^(?=#+ )/m).filter((part) => {
    const heading = part.match(/^### (.+)/)?.[1]?.replace(/\s*\([^)]*\)\s*$/, '');
    if (!heading || STATEMENT.test(heading)) return false;
    return !heading.split(/\s*(?:,|&|\band\b)\s*/).filter(Boolean).every((field) => OBVIOUS.test(field.trim()));
  });
}

/** form.md for the form filler: the form's own page, and each question with its paste-ready answer; one without an answer is left out. */
export function formAnswers(form: string, contact: Contact): { url?: string; answers: [string, string][] } {
  const answers = answerParts(pasteReady(form, contact)).map((part): [string, string] => {
    const [heading, ...rest] = part.split('\n') as [string, ...string[]];
    return [heading.replace(/^### /, '').replace(/\s*\((?:required|optional|assumed)\b[^)]*\)\s*$/i, ''), rest.join('\n').trim()];
  });
  return { url: form.match(FORM_URL)?.[1], answers: answers.filter(([, answer]) => answer) };
}

const short = (q: string): string => (q.length > 80 ? `${q.slice(0, 77)}...` : q);
const title = (part: string): string => short((part.match(/^### (.+)/)?.[1] ?? '').trim());

/**
 * The sheet as `sheet.md` in the folder: where to apply, what to upload, the email to send and the answers to copy, nothing
 * else (owner decision 2026-12-17); and a few lines for the session to show instead of it, with the answers that rest on an
 * assumption (`assumed` in the question's brackets) named. `formRead`: the form's questions are known, so a posting without
 * form.md asks for the usual fields only.
 */
export function sheetFiles(folder: string, rel: string, job?: SheetJob, contact: Contact = {}, formRead = false): { markdown: string; brief: string[] } {
  const read = (f: string) => {
    try {
      return readFileSync(join(folder, f), 'utf8').trim();
    } catch {
      return '';
    }
  };
  const top = (lines: string[]) => lines.slice(0, lines.indexOf('') === -1 ? lines.length : lines.indexOf(''));
  const head = top(applySheet(folder, rel, job));
  // Links relative to sheet.md; the line on missing files keeps its command, which runs from the repository root.
  const missing = head.find((l) => l.startsWith('Missing'));
  const where = top(applySheet(folder, '.', job))
    .filter((l) => !/^(Folder|Found on|To edit|To read|No cover letter)\b/.test(l))
    .map((l) => (l.startsWith('Missing') && missing ? missing : l));
  const form = read('form.md');
  const parts = answerParts(pasteReady(form, contact));
  const links = [contact.linkedin && `LinkedIn: ${contact.linkedin}`, contact.github && `GitHub: ${contact.github}`].filter(Boolean);
  const answers = form ? parts.map((p) => p.trim()).join('\n\n') : formRead ? '' : pasteReady(read('answers.md'), contact);
  const email = outdated(folder, 'email.md', 'email.txt') ? '' : read('email.txt');
  const body = [email && `## Email, to send from your own mail\n${email}`, answers || (formRead && ['Nothing to answer beyond the usual fields.', ...links].join('\n'))];
  const markdown = `${[where.join('\n'), ...body.filter(Boolean)].join('\n\n')}\n`;

  const brief = head.filter((l) => !/^(Folder|To edit|To read):/.test(l));
  const to = email.match(/^To:\s*(.+)$/m)?.[1]?.trim();
  const subject = email.match(/^Subject:\s*(.+)$/m)?.[1]?.trim();
  if (to) brief.push(`Email: to ${to}${subject ? `, subject "${subject}"` : ''}`);
  // The text before form.md's first question says whether a cover letter is asked and what to upload; the form's URL is shown above.
  const intro = (form.split(/^### /m)[0] as string).split('\n');
  const first = intro.map((l) => l.replace(/\bform\b[^\n:]{0,20}:[*_\s]*<?https?:\S+/i, '').trim()).find((l) => l && !l.startsWith('#'));
  if (first) brief.push(`What to send: ${first}`);
  const assumed = parts.map(title).filter((q) => /\([^)]*\bassumed\)$/i.test(q));
  if (assumed.length) brief.push(`Assumed, check these: ${assumed.join('; ')}`);
  const empty = parts.filter((p) => !p.replace(/^### .+/, '').trim()).map(title);
  if (empty.length) brief.push(`NO ANSWER YET: ${empty.join('; ')}`);
  if (read('notes.md')) brief.push(`Read first: [notes.md](${rel}/notes.md)`);
  brief.push(`Sheet: [sheet.md](${rel}/sheet.md)`);
  return { markdown, brief };
}
