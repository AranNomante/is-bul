import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { outdated, pdfName, webLink } from './pdf.ts';
import { formAnswers, type SheetJob } from './sheet.ts';
import { formPage } from './sources/forms.ts';
import type { Contact } from './types.ts';

/** A prepared posting as the extension in `src/filler/` reads it. */
export interface FillerPosting {
  id: string;
  name: string;
  /** The form's own page first, then the posting's other links: the extension fills only a page one of them names. */
  urls: string[];
  /** Question and answer, from form.md. */
  answers: [string, string][];
  files: { cv: { name: string; path: string }; letter?: { name: string; path: string } };
}

const link = (url?: string): string | undefined => url && (webLink(url) ?? url);

/** `config.json`'s contact under the names forms use. Lists give the country as Turkey or Türkiye, some with the province before it. */
export function fillerContact(contact: Contact, homeCity: string) {
  const [first, ...last] = (contact.name ?? '').split(' ');
  return {
    ...contact,
    first,
    last: last.join(' '),
    linkedin: link(contact.linkedin),
    github: link(contact.github),
    website: link(contact.website || contact.github),
    location: [`${homeCity}, Turkey`, `${homeCity}, Türkiye`, `${homeCity}, ${homeCity}, Turkey`, `${homeCity}, ${homeCity}, Türkiye`],
    country: ['Turkey', 'Türkiye'],
  };
}

// Company sites show a Greenhouse form in a frame the extension cannot reach; its embed address is the form alone.
const embedded = (url: string): string =>
  url.replace(/^https:\/\/(?:job-)?boards((?:\.eu)?)\.greenhouse\.io\/([^/?#]+)\/jobs\/(\d+).*$/, 'https://job-boards$1.greenhouse.io/embed/job_app?for=$2&token=$3');

/**
 * Writes the extension with its data into `dir`: the files of `src/filler/`, `data.json` and the PDFs of every posting whose folder
 * holds a CV PDF, unless its CV or cover letter changed since its PDF was made. Everything in it stays on this machine; `dir` is under `out/`, which is gitignored.
 */
export function writeFiller(dir: string, prepared: { job: SheetJob; folder: string }[], contact: Contact, homeCity: string): FillerPosting[] {
  cpSync(join(import.meta.dirname, 'filler'), dir, { recursive: true });
  const pdfs = join(dir, 'files');
  mkdirSync(pdfs, { recursive: true });
  const postings: FillerPosting[] = [];
  for (const { job, folder } of prepared) {
    if ((['cv', 'cover-letter'] as const).some((kind) => outdated(folder, `${kind}.md`, pdfName(contact.name, kind)))) continue;
    const attach = (kind: 'cv' | 'cover-letter') => {
      const name = pdfName(contact.name, kind);
      if (!existsSync(join(folder, name))) return undefined;
      const path = `files/${basename(folder)}/${kind}.pdf`;
      mkdirSync(join(dir, 'files', basename(folder)), { recursive: true });
      copyFileSync(join(folder, name), join(dir, path));
      return { name, path };
    };
    const cv = attach('cv');
    if (!cv) continue;
    // The PDF of a letter that was deleted since is not sent.
    const letter = existsSync(join(folder, 'cover-letter.md')) ? attach('cover-letter') : undefined;
    const form = join(folder, 'form.md');
    const { url, answers } = existsSync(form) ? formAnswers(readFileSync(form, 'utf8'), fillerContact(contact, homeCity)) : { url: undefined, answers: [] };
    const urls = [embedded(url ?? job.form_url ?? formPage(job.apply_url || job.url)), job.apply_url, job.url].filter((u): u is string => !!u && /^https?:/.test(u));
    if (urls.length) postings.push({ id: job.id, name: `${job.company} - ${job.title}`, urls, answers, files: { cv, letter } });
  }
  writeFileSync(join(dir, 'data.json'), JSON.stringify({ contact: fillerContact(contact, homeCity), postings }, null, 1));
  // Last, and only what is no longer held: another session may be copying the same PDFs.
  for (const old of readdirSync(pdfs)) if (!postings.some((p) => p.files.cv.path.startsWith(`files/${old}/`))) rmSync(join(pdfs, old), { recursive: true, force: true });
  return postings;
}

/** Opens a link in the owner's default browser. No shell: the link comes from a posting. */
export function openInBrowser(url: string): void {
  const [command, ...args] = { win32: ['rundll32', 'url.dll,FileProtocolHandler'], darwin: ['open'] }[process.platform as string] ?? ['xdg-open'];
  execFileSync(command as string, [...args, url]);
}
