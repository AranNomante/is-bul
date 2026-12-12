import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** A stored posting, for the lines on where to apply. */
export interface SheetJob {
  id: string;
  company: string;
  title: string;
  url: string;
  status: string;
}

/**
 * What the owner needs to apply, from the files in a tailored folder, so a skill shows it without reading each file: where
 * to apply, the files to upload, edit and read as Markdown links (`rel` is the folder's path from the repository root),
 * missing PDFs, email.txt, form.md and the "check before sending" part of notes.md. Reads only; `pdf` makes missing files.
 */
export function applySheet(folder: string, rel: string, job?: SheetJob): string[] {
  const files = readdirSync(folder).sort();
  const has = (f: string) => files.includes(f);
  const read = (f: string) => (has(f) ? readFileSync(join(folder, f), 'utf8').trim() : '');
  const links = (names: string[]) => names.map((f) => `[${f}](${rel}/${f})`).join(', ');
  const lines: string[] = [];
  const form = read('form.md');
  // The form's own page, when /tailor or /apply named it ("Form: <url>", "Form adresi: <url>").
  const formUrl = form.match(/^[^\n]*\bform\b[^\n:]{0,20}:[*_\s]*<?(https?:\/\/[^\s>)*]+)/im)?.[1];
  if (job) lines.push(`${job.company} - ${job.title}`, `Apply at: ${job.url}`);
  if (formUrl && formUrl !== job?.url) lines.push(`Form: ${formUrl}`);
  lines.push(`Folder: [${rel}/](${rel}/)`);
  const pdfs = files.filter((f) => f.endsWith('.pdf'));
  const groups: [string, string[]][] = [
    ['Upload', pdfs],
    ['To edit', ['cv.md', 'cover-letter.md', 'email.md'].filter(has)],
    ['To read', ['form.md', 'notes.md', 'email.txt'].filter(has)],
  ];
  for (const [label, names] of groups) if (names.length) lines.push(`${label}: ${links(names)}`);
  const missing = [
    has('cv.md') && !pdfs.some((f) => /(^|-)cv\.pdf$/i.test(f)) && 'the CV PDF',
    has('cover-letter.md') && !pdfs.some((f) => /cover-letter\.pdf$/i.test(f)) && 'the cover letter PDF',
    has('email.md') && !has('email.txt') && 'email.txt',
  ].filter(Boolean);
  if (missing.length) lines.push(`Missing: ${missing.join(', ')}; make them with node src/cli.ts pdf ${job?.id ?? rel}`);
  // A general CV from /cv (out/general*) never has a cover letter.
  if (has('cv.md') && !has('cover-letter.md') && !basename(folder).startsWith('general')) lines.push('No cover letter: the form does not ask for one');
  const email = read('email.txt');
  if (email) lines.push('', '--- email.txt, to send from your own mail', email);
  if (form) lines.push('', '--- form.md', form);
  // cv-tailor writes the notes in the owner's summary language: "Check before sending" or "Göndermeden önce kontrol et".
  const check = read('notes.md')
    .match(/^##+\s*(?:check before sending|göndermeden\b)[^\n]*\n([\s\S]*?)(?=^##?\s|(?![\s\S]))/im)?.[1]
    ?.trim();
  if (check) lines.push('', '--- notes.md, check before sending', check);
  if (job && !['applied', 'interview', 'offer', 'rejected'].includes(job.status)) lines.push('', `After applying: node src/cli.ts status ${job.id} applied`);
  return lines;
}
