import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeRe, norm, words } from './text.ts';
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

/** A web address as a link or a form takes it: with its scheme, and letters outside ASCII ("/in/ağa") percent-encoded. Null for text that is none ("coming soon"). */
export function webLink(url: string): string | null {
  const parsed = URL.parse(/^https?:/i.test(url) ? url : `https://${url}`);
  return parsed?.hostname.includes('.') ? parsed.href : null;
}

/** The contact details as Markdown links, for the PDF: the text stays as it is, and a click opens the page or a mail. */
export function linkContact(contact: Contact = {}): Contact {
  const linked = { ...contact };
  if (contact.email) linked.email = `[${contact.email}](mailto:${contact.email})`;
  for (const field of ['linkedin', 'github', 'website'] as const) {
    const value = contact[field];
    const href = value && webLink(value);
    if (href) linked[field] = `[${value}](<${href}>)`;
  }
  return linked;
}

/** Brackets, TODOs and XX left in a document meant for an employer; Markdown links `[text](url)` are fine. */
export function leftovers(text: string): string[] {
  const found = text.match(/\[[^\]\n]{0,40}\](?!\()|\bTODO\b|\bXX+\b/g) ?? [];
  return [...new Set(found)];
}

/** Page count from a PDF's page tree (`/Type /Pages ... /Count n`); null when the tree is hidden in a compressed object stream. */
export function pdfPages(bytes: Buffer): number | null {
  let pages: number | null = null;
  for (const [, body] of bytes.toString('latin1').matchAll(/\bobj\b([\s\S]*?)\bendobj\b/g)) {
    const count = /\/Type\s*\/Pages\b/.test(body) ? body.match(/\/Count\s+(\d+)/) : null;
    if (count) pages = Math.max(pages ?? 0, Number(count[1]));
  }
  return pages;
}

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ocak|şub|mart|nis|mayıs|haz|tem|ağu|eyl|eki|kas|ara';
// A month and year ("Mar 2021", "Mart 2021") or a bare year, in the order the CV gives them.
const DATE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?:${MONTHS})[\p{L}]*\.?\s+)?(?:19|20)\d{2}(?!\d)`, 'giu');

/** The text as an ATS would compare it: ligatures folded, case, quotes, dashes and whitespace levelled. */
const flat = (s: string): string =>
  norm(s.normalize('NFKC').replace(/­/g, ''))
    .replace(/ı/g, 'i')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―]/g, '-')
    .replace(/\s+/g, ' ').trim();

/** A Markdown line as it reads once printed: links, emphasis and code marks taken off. */
const plain = (s: string): string => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').trim();

/** Each item must come after the one before it; one found only earlier is out of order, one found nowhere is missing. */
function inOrder(items: string[], haystack: string): { missing: string[]; outOfOrder: string[] } {
  const missing: string[] = [];
  const outOfOrder: string[] = [];
  let pos = 0;
  for (const item of items) {
    const want = flat(item);
    const at = haystack.indexOf(want, pos);
    if (at >= 0) pos = at + want.length;
    else (haystack.includes(want) ? outOfOrder : missing).push(item);
  }
  return { missing: [...new Set(missing)], outOfOrder: [...new Set(outOfOrder)] };
}

const quoted = (xs: string[]): string => xs.map((x) => `"${x}"`).join(', ');

/** Spellings of one tool that an ATS keyword match should count as the same; hyphens, spaces and dots between parts are handled below. */
const ALIASES = [['postgres', 'postgresql'], ['kubernetes', 'k8s']];
// Go the language, not the verb: with its capital ("Go to market" and "Go live" left out), or between commas or slashes.
const GO = /\bG[oO]\b(?![- ](?:to|live|for|the|on|from|where|into|through|above|beyond|ahead|further|deep|big|global)\b)|(?<=[,/(] ?)go(?= ?[,/)])/g;
const nameGo = (s: string): string => s.replace(GO, 'golang');

/**
 * The term as a pattern: "full-stack" also matches "fullstack" and "full stack", "fullstack" matches the other two (a one-word
 * term of 6 letters or more may be split anywhere; shorter ones would match too much), and an alias matches its other spellings.
 */
function termPattern(term: string): string {
  const t = flat(term) === 'go' ? 'golang' : flat(term);
  const spellings = ALIASES.find((group) => group.includes(t)) ?? [t];
  const sep = '[-\\s.]?';
  return spellings
    .map((x) => {
      const parts = x.split(/[-\s.]+/);
      return parts.length === 1 && x.length >= 6 ? [...x].map(escapeRe).join(sep) : parts.map(escapeRe).join(sep);
    })
    .join('|');
}

/** A plural counts too: "ai agent" is on a CV that says "AI agents". */
const hasTerm = (haystack: string, term: string): boolean => words(`(?:${termPattern(term)})s?`).test(haystack);
/** Exact spelling only: the PDF check looks for a term the PDF text broke apart ("Postgre SQL"), which the loose match would accept. */
const hasExact = (haystack: string, term: string): boolean => words(escapeRe(flat(term))).test(haystack);

/**
 * The terms of `keywords` (config.json's profile keywords) that the posting names, split into those the CV text has and those it
 * lacks: the keyword match an ATS makes, in code. Terms outside `keywords` are not seen.
 */
export function keywordFit(posting: string, cv: string, keywords: string[]): { found: string[]; missing: string[] } {
  const p = flat(nameGo(posting));
  const doc = flat(nameGo(cv));
  // "full-stack" and "fullstack" on the keyword list are one term.
  const seen = new Set<string>();
  const terms = keywords.filter((k) => {
    const key = flat(k).replace(/[-\s.]/g, '');
    if (seen.has(key) || !hasTerm(p, k)) return false;
    seen.add(key);
    return true;
  });
  return { found: terms.filter((k) => hasTerm(doc, k)), missing: terms.filter((k) => !hasTerm(doc, k)) };
}

/**
 * What an ATS would lose from a CV PDF, read from the text `pdftotext -layout` gives back: the name, the section and role headings
 * and the dates, each of which must appear in the order the Markdown has them; the contact details the CV holds; and the keywords of
 * `keywords` that the posting names, split into those lost between the Markdown and the PDF and those the CV never had. Empty when
 * nothing is wrong. `markdown` is the CV after `fillContact`.
 */
export function parseCheck(markdown: string, extracted: string, options: { contact?: Contact; posting?: string; keywords?: string[] } = {}): string[] {
  const problems: string[] = [];
  const text = flat(extracted);
  const name = markdown.match(/^#[ \t]+(.+)$/m)?.[1];
  const headings = [...markdown.matchAll(/^#{2,3}[ \t]+(.+)$/gm)].map((m) => plain(m[1]));
  const sequences: [string, string[]][] = [
    ['name and headings', [...(name ? [plain(name)] : []), ...headings]],
    ['dates', markdown.match(DATE) ?? []],
  ];
  for (const [label, items] of sequences) {
    const { missing, outOfOrder } = inOrder(items, text);
    if (missing.length) problems.push(`${label} missing from the PDF text: ${quoted(missing)}`);
    if (outOfOrder.length) problems.push(`${label} out of reading order in the PDF text: ${quoted(outOfOrder)}`);
  }
  const digits = (s: string): string => s.replace(/\D/g, '');
  const lost = Object.values(PLACEHOLDERS).flatMap((field) => {
    const value = options.contact?.[field];
    if (!value || !markdown.includes(value)) return [];
    return (field === 'phone' ? digits(extracted).includes(digits(value)) : text.includes(flat(value))) ? [] : [field];
  });
  if (lost.length) problems.push(`contact details missing from the PDF text: ${lost.join(', ')}`);
  const { found, missing: absentTerms } = keywordFit(options.posting ?? '', markdown, options.keywords ?? []);
  const doc = flat(markdown);
  const lostTerms = found.filter((k) => hasExact(doc, k) && !hasExact(text, k));
  if (lostTerms.length) problems.push(`posting terms on the CV but missing from the PDF text: ${quoted(lostTerms)}`);
  if (absentTerms.length) problems.push(`posting terms not on the CV (a gap, or add them if they are true): ${quoted(absentTerms)}`);
  return problems;
}

/** pdftotext (poppler) on PATH, or null. */
export function findPdftotext(): string | null {
  return findExecutable(['pdftotext.exe', 'pdftotext'], pathDirs());
}

/** The CV PDF named on profile.md's `Source CV:` line, without the note after it ("(English, 2 pages), read ..."). */
export function sourceCvPath(profile: string): string | null {
  return profile.match(/^Source CV:\s*`?(.+?\.pdf)\b/im)?.[1]?.trim() ?? null;
}

/** The text of a PDF in reading order, as `pdftotext -layout` gives it. */
export function extractPdfText(pdf: string, pdftotext: string): string {
  return execFileSync(pdftotext, ['-layout', '-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
}

/** `Ada-Lovelace-CV.pdf` rather than `cv.pdf`: recruiters and ATSs see the file name. ASCII only, for older ATSs. */
export function pdfName(name: string | undefined, kind: 'cv' | 'cover-letter'): string {
  const suffix = kind === 'cv' ? 'CV' : 'Cover-Letter';
  if (!name?.trim()) return `${kind}.pdf`;
  const ascii = name
    .replace(/ı/g, 'i').replace(/İ/g, 'I')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${ascii}-${suffix}.pdf`;
}

/** Whether `source` (cv.md, say) changed after `made` was made from it, or `made` is missing: an old one must not go to an employer. */
export function outdated(folder: string, source: string, made: string): boolean {
  const changed = (file: string) => statSync(join(folder, file), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  return changed(source) > changed(made);
}

// The policy keeps the page from running a script or loading anything from the web: its text may repeat a posting's.
const PRINT_HEAD = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src file: data:">
<style>
@page { size: A4; margin: 16mm 18mm; }
body { max-width: none; margin: 0; padding: 0; font-family: "Segoe UI", Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.4; color: #111; }
h1 { font-size: 20pt; margin: 0 0 2pt; }
h2 { font-size: 12pt; margin: 12pt 0 4pt; border-bottom: 1px solid #999; }
h3 { font-size: 10.5pt; margin: 8pt 0 2pt; }
p, ul { margin: 0 0 6pt; }
li { margin: 0 0 2pt; }
a { color: #1a4f9c; text-decoration: none; }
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
 * headless browser prints it. The Markdown file is left as it is; the filled HTML goes to a folder of its own in `tmpDir`, deleted
 * at the end: two runs at once would print each other's text.
 */
export function markdownToPdf(folder: string, name: 'cv' | 'cover-letter', contact: Contact | undefined, tmpDir: string, tools: { pandoc: string; browser: string }): { pdf: string; filled: string; missing: string[]; leftovers: string[] } {
  const source = readFileSync(join(folder, `${name}.md`), 'utf8');
  const { text, missing } = fillContact(source, contact);
  const pdf = join(folder, pdfName(contact?.name, name));
  const work = mkdtempSync(join(tmpDir, 'pdf-'));
  try {
    const md = join(work, `${name}.md`);
    const html = join(work, `${name}.html`);
    const head = join(work, 'head.html');
    writeFileSync(md, fillContact(source, linkContact(contact)).text);
    writeFileSync(head, PRINT_HEAD);
    // GitHub's rules: by pandoc's own, a list or heading with no empty line before it becomes part of what is above it.
    execFileSync(tools.pandoc, [md, '-f', 'gfm+smart', '-s', '--metadata', `pagetitle=${name}`, '-H', head, '-o', html], { stdio: 'inherit' });
    // The browser says nothing when it cannot replace a PDF that is open elsewhere, and the old one would pass for the new.
    rmSync(pdf, { force: true });
    execFileSync(tools.browser, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, html], { stdio: 'ignore' });
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  if (!existsSync(pdf)) throw new Error(`The browser wrote no ${pdf}`);
  return { pdf, filled: text, missing, leftovers: leftovers(text) };
}
