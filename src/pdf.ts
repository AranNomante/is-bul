import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeRe } from './text.ts';
import type { Contact } from './types.ts';

/** The placeholders cv-tailor writes, with the `contact` field of config.json that fills each. */
const PLACEHOLDERS: Record<string, keyof Contact> = {
  '[email]': 'email',
  '[phone]': 'phone',
  '[LinkedIn]': 'linkedin',
  '[GitHub]': 'github',
  '[website]': 'website',
};

// The separator between contact items on the header line, as cv-tailor writes it.
const SEPARATOR = String.raw`[ \t]*[·•|][ \t]*`;

/**
 * Fills the contact placeholders. One without a value in config.json is taken out with its separator, so the document
 * never shows a bare `[LinkedIn]`; it is returned in `missing` so the owner can add it, unless config.json gives it as
 * an empty string: the owner has none.
 */
export function fillContact(markdown: string, contact: Contact = {}): { text: string; missing: string[] } {
  let text = markdown;
  const missing: string[] = [];
  for (const [placeholder, field] of Object.entries(PLACEHOLDERS)) {
    if (!text.includes(placeholder)) continue;
    const value = contact[field];
    if (value) {
      text = text.replaceAll(placeholder, value);
      continue;
    }
    const p = escapeRe(placeholder);
    text = text.replace(new RegExp(`${SEPARATOR}${p}|${p}${SEPARATOR}|${p}`, 'g'), '');
    if (value !== '') missing.push(placeholder);
  }
  return { text, missing };
}

/** Brackets, TODOs and XX left in a document meant for an employer; Markdown links `[text](url)` are fine. */
export function leftovers(text: string): string[] {
  const found = text.match(/\[[^\]\n]{0,40}\](?!\()|\bTODO\b|\bXX+\b/g) ?? [];
  return [...new Set(found)];
}

/** `Ada-Lovelace-CV.pdf` rather than `cv.pdf`: recruiters and ATSs see the file name. ASCII only, for older ATSs. */
/** Page count from a PDF's page tree (`/Type /Pages ... /Count n`); null when the tree is hidden in a compressed object stream. */
export function pdfPages(bytes: Buffer): number | null {
  let pages: number | null = null;
  for (const [, body] of bytes.toString('latin1').matchAll(/\bobj\b([\s\S]*?)\bendobj\b/g)) {
    const count = /\/Type\s*\/Pages\b/.test(body) ? body.match(/\/Count\s+(\d+)/) : null;
    if (count) pages = Math.max(pages ?? 0, Number(count[1]));
  }
  return pages;
}

export function pdfName(name: string | undefined, kind: 'cv' | 'cover-letter'): string {
  const suffix = kind === 'cv' ? 'CV' : 'Cover-Letter';
  if (!name?.trim()) return `${kind}.pdf`;
  const ascii = name
    .replace(/ı/g, 'i').replace(/İ/g, 'I')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${ascii}-${suffix}.pdf`;
}

const PRINT_CSS = `<style>
@page { size: A4; margin: 16mm 18mm; }
body { max-width: none; margin: 0; padding: 0; font-family: "Segoe UI", Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.4; color: #111; }
h1 { font-size: 20pt; margin: 0 0 2pt; }
h2 { font-size: 12pt; margin: 12pt 0 4pt; border-bottom: 1px solid #999; }
h3 { font-size: 10.5pt; margin: 8pt 0 2pt; }
p, ul { margin: 0 0 6pt; }
li { margin: 0 0 2pt; }
a { color: inherit; text-decoration: none; }
</style>`;

function findExecutable(names: string[], dirs: string[]): string | null {
  for (const dir of dirs) {
    for (const name of names) {
      const path = join(dir, name);
      if (existsSync(path)) return path;
    }
  }
  return null;
}

function pathDirs(): string[] {
  return (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean);
}

/** pandoc on PATH, or where its Windows installer puts it (a fresh install is not on PATH until the shell restarts). */
export function findPandoc(): string | null {
  const local = process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'Pandoc')] : [];
  return findExecutable(['pandoc.exe', 'pandoc'], [...pathDirs(), ...local, 'C:\\Program Files\\Pandoc']);
}

/** A Chromium-based browser that can print to PDF headless. */
export function findBrowser(): string | null {
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean) as string[];
  return findExecutable(
    ['chrome.exe', 'msedge.exe', 'Google Chrome', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'],
    [
      ...pf.flatMap((p) => [join(p, 'Google', 'Chrome', 'Application'), join(p, 'Microsoft', 'Edge', 'Application')]),
      '/Applications/Google Chrome.app/Contents/MacOS',
      ...pathDirs(),
    ],
  );
}

/**
 * Turns `<name>.md` in `folder` into `<name>.pdf`: contact placeholders filled from config.json, then pandoc to HTML, then a
 * headless browser prints it. The Markdown file is left as it is; the filled HTML goes to `tmpDir`.
 */
export function markdownToPdf(folder: string, name: 'cv' | 'cover-letter', contact: Contact | undefined, tmpDir: string, tools: { pandoc: string; browser: string }): { pdf: string; missing: string[]; leftovers: string[] } {
  const { text, missing } = fillContact(readFileSync(join(folder, `${name}.md`), 'utf8'), contact);
  const md = join(tmpDir, `pdf-${name}.md`);
  const html = join(tmpDir, `pdf-${name}.html`);
  const css = join(tmpDir, 'pdf-style.html');
  writeFileSync(md, text);
  writeFileSync(css, PRINT_CSS);
  execFileSync(tools.pandoc, [md, '-s', '--metadata', `pagetitle=${name}`, '-H', css, '-o', html], { stdio: 'inherit' });
  const pdf = join(folder, pdfName(contact?.name, name));
  execFileSync(tools.browser, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, html], { stdio: 'ignore' });
  if (!existsSync(pdf)) throw new Error(`The browser wrote no ${pdf}`);
  return { pdf, missing, leftovers: leftovers(text) };
}
