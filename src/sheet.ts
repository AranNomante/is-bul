import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Contact } from './types.ts';

/** A stored posting, for the lines on where to apply. */
export interface SheetJob {
  id: string;
  company: string;
  title: string;
  url: string;
  /** The posting on its employer's own board, when `url` is another site's page for it. */
  apply_url?: string | null;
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

/**
 * What the owner needs to apply, from the files in a tailored folder, so a skill shows it without reading each file: where
 * to apply, the files to upload, edit and read as Markdown links (`rel` is the folder's path from the repository root),
 * missing PDFs, email.txt, form.md and the "check before sending" part of notes.md. Reads only; `pdf` makes missing files.
 */
/** The line naming the form's own page, when /tailor or /apply named it ("Form: <url>", "Form adresi: <url>"). */
const FORM_URL = /^[^\n]*\bform\b[^\n:]{0,20}:[*_\s]*<?(https?:\/\/[^\s>)*]+)/im;

export function applySheet(folder: string, rel: string, job?: SheetJob): string[] {
  const files = readdirSync(folder).sort();
  const has = (f: string) => files.includes(f);
  const read = (f: string) => (has(f) ? readFileSync(join(folder, f), 'utf8').trim() : '');
  const links = (names: string[]) => names.map((f) => `[${f}](${rel}/${f})`).join(', ');
  const lines: string[] = [];
  const form = read('form.md');
  const formUrl = form.match(FORM_URL)?.[1];
  const applyAt = job?.apply_url || job?.url;
  if (job) lines.push(`${job.company} - ${job.title}`, `Apply at: ${applyAt}`);
  if (job && applyAt !== job.url) lines.push(`Found on: ${job.url}`);
  if (formUrl && formUrl !== applyAt) lines.push(`Form: ${formUrl}`);
  lines.push(`Folder: [${rel}/](${rel}/)`);
  const pdfs = files.filter((f) => f.endsWith('.pdf'));
  const groups: [string, string[]][] = [
    ['Upload', pdfs],
    ['To edit', ['cv.md', 'cover-letter.md', 'email.md'].filter(has)],
    ['To read', ['form.md', 'answers.md', 'notes.md', 'email.txt'].filter(has)],
  ];
  for (const [label, names] of groups) if (names.length) lines.push(`${label}: ${links(names)}`);
  const missing = [
    has('cv.md') && !pdfs.some((f) => /(^|-)cv\.pdf$/i.test(f)) && 'the CV PDF',
    has('cover-letter.md') && !pdfs.some((f) => /cover-letter\.pdf$/i.test(f)) && 'the cover letter PDF',
    has('email.md') && !has('email.txt') && 'email.txt',
  ].filter(Boolean);
  if (missing.length) lines.push(`Missing: ${missing.join(', ')}; make them with node src/cli.ts pdf ${job?.id ?? rel}`);
  if (claimsNoLetter(folder)) lines.push('No cover letter: the form does not ask for one');
  const email = read('email.txt');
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
    [/first name|given name/i, first],
    [/last name|family name|surname/i, last.join(' ')],
    [/e-?mail/i, contact.email],
    [/phone/i, contact.phone],
    [/linked ?in/i, contact.linkedin],
    [/website|portfolio|blog/i, contact.website || contact.github],
    [/github/i, contact.github],
    [/name/i, contact.name],
  ];
  let heading = '';
  return markdown
    .split('\n')
    .flatMap((raw) => {
      const line = raw.replace(/\**OWNER DECIDES.*$/, '');
      if (line !== raw && !/[\p{L}\p{N}]/u.test(line)) return [];
      if (line.startsWith('#')) heading = line;
      if (/^(Source|How|Add):/.test(line)) return [];
      if (!/^from config\.json contact/i.test(line)) return [line];
      return [fields.find(([re]) => re.test(heading))?.[1] || ''];
    })
    .join('\n');
}

/** The questions (`###` headings) with nothing to paste under them: the owner answers those in the form. */
function leftToOwner(form: string): string[] {
  return form
    .split(/^(?=#)/m)
    .map((part) => part.match(/^### (.+)([\s\S]*)$/))
    .flatMap((m) => (m && !m[2]?.trim() ? [(m[1] as string).trim()] : []));
}

/**
 * The sheet as `sheet.md` in the folder, links relative to it, and a few lines for the session to show instead of the whole
 * sheet: where to apply, what to upload, the email's address and subject, the questions left to the owner, a link to the file.
 */
export function sheetFiles(folder: string, rel: string, job?: SheetJob, contact: Contact = {}): { markdown: string; brief: string[] } {
  const head = applySheet(folder, rel, job);
  // Links relative to sheet.md; the Missing line keeps its command, which runs from the repository root.
  const missing = head.find((l) => l.startsWith('Missing:'));
  const full = applySheet(folder, '.', job)
    .filter((l) => !l.startsWith('Folder:'))
    .map((l) => (l.startsWith('Missing:') && missing ? missing : l.startsWith('--- ') ? `## ${l.slice(4)}` : l));
  const markdown = pasteReady(`${full.join('\n')}\n`, contact);
  const brief = head.slice(0, head.indexOf('') === -1 ? head.length : head.indexOf('')).filter((l) => !/^(Folder|To edit|To read):/.test(l));
  const read = (f: string) => {
    try {
      return readFileSync(join(folder, f), 'utf8');
    } catch {
      return '';
    }
  };
  const email = read('email.txt');
  const to = email.match(/^To:\s*(.+)$/m)?.[1]?.trim();
  const subject = email.match(/^Subject:\s*(.+)$/m)?.[1]?.trim();
  if (to) brief.push(`Email: to ${to}${subject ? `, subject "${subject}"` : ''}`);
  const form = read('form.md');
  // The text before form.md's first question says whether a cover letter is asked and what to upload; the form's URL is shown above.
  const intro = (form.split(/^### /m)[0] as string).split('\n');
  const first = intro.map((l) => l.replace(/\bform\b[^\n:]{0,20}:[*_\s]*<?https?:\S+/i, '').trim()).find((l) => l && !l.startsWith('#'));
  if (first) brief.push(`What to send: ${first}`);
  const left = leftToOwner(pasteReady(form, contact)).map((q) => (q.length > 80 ? `${q.slice(0, 77)}...` : q));
  if (left.length) brief.push(`Yours to answer: ${left.join('; ')}`);
  brief.push(`Sheet: [sheet.md](${rel}/sheet.md)`);
  return { markdown, brief };
}
