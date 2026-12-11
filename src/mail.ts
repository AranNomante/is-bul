import { readFileSync, rmSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { guard } from './guard.ts';
import { baseDomain } from './inbox.ts';
import { decodeEntities, norm } from './text.ts';

/**
 * The check an employer's mail gets before `/reply` drafts an answer to it, or `/inbox` reads it in full: what the owner
 * cannot see but a model reads (hidden HTML, comments, text in the markup itself, a plain-text part that differs from the
 * visible mail, invisible characters), lines addressed to an AI, and links whose text shows another site than they open.
 * Warnings for the owner, never a verdict: a scam that asks for money in plain words is for the skill's checklist, not for
 * this code.
 */
export interface MailCheck {
  /** What the owner should look at before anything is drafted; [] when nothing was found. */
  flags: string[];
  /** The domains the mail links to, for comparison with the company's own. */
  linkHosts: string[];
}

/** A part of the HTML its reader does not see. */
export interface Hidden {
  start: number;
  end: number;
  text: string;
  why: string;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const COMMENT = /<!--([\s\S]*?)-->/g;
const OPEN_TAG = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
// Elements whose content is text no page shows. Text left loose in a head does show: browsers move it into the body.
const RAW_TEXT = /<(script|style|title)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;

/** A mail's HTML as plain text. Unlike `htmlToText`, `&lt;name@host&gt;` stays text: mail is never entity-escaped HTML. */
function mailText(html: string): string {
  return decodeEntities(
    html
      .replace(COMMENT, '')
      .replace(RAW_TEXT, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<(p|div|tr|h[1-6]|ol|ul|table|blockquote|hr)\b[^>]*>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|ul|ol|li|tr|table|section|article|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Why an element's attributes hide it from the reader, or null. */
function hidingReason(attrs: string): string | null {
  if (/\shidden(?=[\s>=/]|$)/i.test(attrs)) return 'hidden attribute';
  const m = attrs.match(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const style = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
  if (/display\s*:\s*none/.test(style)) return 'display:none';
  if (/visibility\s*:\s*hidden/.test(style)) return 'visibility:hidden';
  if (/(?:^|[;\s])opacity\s*:\s*0*(?:\.0*)?\s*(?:[;!]|$)/.test(style)) return 'opacity 0';
  if (/font-size\s*:\s*(?:0(?:\.\d+)?|1)(?:px|pt|em|rem|%)?\s*(?:[;!]|$)/.test(style)) return 'font size 0 or 1';
  if (/mso-hide\s*:\s*all/.test(style)) return 'mso-hide';
  if (/max-height\s*:\s*0(?:px)?\s*(?:[;!]|$)/.test(style)) return 'max-height 0';
  if (/(?:left|top|text-indent)\s*:\s*-\d{3,}/.test(style)) return 'off screen';
  const fontColor = attrs.match(/\scolor\s*=\s*["']?\s*(#?\w+)/i)?.[1]?.toLowerCase();
  const white =
    /(?:^|[;\s])color\s*:\s*(?:#fff(?:fff)?\b|white\b|rgba?\(\s*255\s*,\s*255\s*,\s*255)/.test(style) ||
    fontColor === '#fff' ||
    fontColor === '#ffffff' ||
    fontColor === 'white';
  // A button sets its own background; white text without one reads as hidden on the usual white mail.
  if (white && !/background/.test(style)) return 'white text';
  return null;
}

/** Where the element opened before `from` ends: after its matching closing tag, or at the end of the HTML. */
function elementEnd(html: string, tag: string, from: number): number {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) {
      depth--;
      if (depth === 0) return m.index + m[0].length;
    } else if (!m[0].endsWith('/>')) depth++;
  }
  return html.length;
}

/** The HTML with every comment blanked out, the length kept, so positions still match. */
const blankComments = (html: string): string => html.replace(COMMENT, (c) => ' '.repeat(c.length));

/** Elements hidden by style or attribute that hold text, outermost only. */
function hiddenElements(html: string): Hidden[] {
  const src = blankComments(html);
  const found: Hidden[] = [];
  const tags = new RegExp(OPEN_TAG.source, 'gi');
  for (let m = tags.exec(src); m; m = tags.exec(src)) {
    const name = (m[1] as string).toLowerCase();
    if (VOID.has(name) || name === 'script' || name === 'style' || m[0].endsWith('/>')) continue;
    const why = hidingReason(m[2] as string);
    if (!why) continue;
    const end = elementEnd(src, name, m.index + m[0].length);
    const text = mailText(src.slice(m.index + m[0].length, end)).replace(/\s+/g, ' ').trim();
    if (text) found.push({ start: m.index, end, text, why });
    tags.lastIndex = end;
  }
  return found;
}

/** Comments with words in them; Outlook's conditional comments (`<!--[if mso]>`) are markup, not text. */
function hiddenComments(html: string): Hidden[] {
  const found: Hidden[] = [];
  for (const m of html.matchAll(COMMENT)) {
    const body = m[1] as string;
    if (/^\s*\[(?:if|endif)\b/i.test(body) || /<!\[endif\]\s*$/i.test(body)) continue;
    const text = body.replace(/\s+/g, ' ').trim();
    if (text.split(' ').filter((w) => /\p{L}/u.test(w)).length >= 3) found.push({ start: m.index, end: m.index + m[0].length, text, why: 'comment' });
  }
  return found;
}

/** Text in an HTML mail that its reader does not see, in the order it appears. */
export function hiddenParts(html: string): Hidden[] {
  return [...hiddenElements(html), ...hiddenComments(html)].sort((a, b) => a.start - b.start);
}

/** The HTML as its reader sees it: hidden elements and comments taken out. */
export function visibleText(html: string): string {
  const src = blankComments(html);
  let out = '';
  let at = 0;
  for (const h of hiddenElements(html)) {
    out += src.slice(at, h.start);
    at = h.end;
  }
  return mailText(out + src.slice(at));
}

const ATTR_VALUE = /\s[\w:.-]+\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
// Declarations and processing instructions, which a page keeps out of sight like comments: <!DOCTYPE …>, <! …>, <?xml …>.
const DECLARATION = /<!(?!--)([^>]*)>|<\?([^>]*)>/g;

/**
 * Text in a mail's markup that its reader never sees but a model reading the HTML does: the content of script, style and
 * title elements, attribute values (alt, title, data-…), and `<!…>` and `<?…>` declarations. Comments are hidden parts of
 * their own.
 */
function markupText(html: string): string {
  const parts: string[] = [];
  const src = blankComments(html).replace(RAW_TEXT, (_all: string, _name: string, text: string) => {
    parts.push(text);
    return ' ';
  });
  for (const m of src.matchAll(DECLARATION)) parts.push((m[1] ?? m[2]) as string);
  for (const m of src.matchAll(OPEN_TAG)) for (const a of (m[2] as string).matchAll(ATTR_VALUE)) parts.push((a[1] ?? a[2]) as string);
  return decodeEntities(parts.join('\n'));
}

/** Lowercase words only, space-padded, so one text can be looked for inside another word by word. */
const flatten = (s: string): string =>
  ` ${norm(s)
    .replace(/https?:\/\/[^\s>)\]]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

/**
 * Sentences of a mail's plain-text part, of 5 words or more, that its visible HTML does not hold. A model reads the
 * plain-text part while the owner sees the HTML, so text only there is hidden from the owner. Wrapped lines, quote marks
 * and list numbers are taken into account.
 */
export function plainOnly(plain: string, visible: string): string[] {
  const seen = flatten(visible);
  const out: string[] = [];
  for (const raw of plain.split('\n')) {
    const line = raw.replace(/^\s*(?:>\s*)+/, '').replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '');
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      const words = flatten(sentence);
      if (words.trim().split(' ').length < 5) continue;
      if (!seen.includes(words)) out.push(sentence.trim());
    }
  }
  return [...new Set(out)];
}

const LINK = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const HREF = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const URL_TEXT = /^(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})(?:[/?#]\S*)?$/i;
const EMAIL_TEXT = /^[\w.+-]+@((?:[\w-]+\.)+[a-z]{2,})$/i;

/** The host a link opens (http, https) or the domain it writes to (mailto), or null. */
function linkTarget(href: string): { host: string; mail: boolean } | null {
  const h = decodeEntities(href).trim();
  if (/^mailto:/i.test(h)) {
    const domain = h.match(/@([^?>\s]+)/)?.[1];
    return domain ? { host: domain.toLowerCase(), mail: true } : null;
  }
  try {
    const u = new URL(h);
    return u.protocol === 'http:' || u.protocol === 'https:' ? { host: u.hostname.toLowerCase(), mail: false } : null;
  } catch {
    return null;
  }
}

function hrefOf(attrs: string): string | null {
  const m = attrs.match(HREF);
  return m?.[1] ?? m?.[2] ?? null;
}

/** Links whose visible text is an address or a site other than the one they open or write to. */
export function linkMismatches(html: string): string[] {
  const out: string[] = [];
  for (const m of blankComments(html).matchAll(LINK)) {
    const href = hrefOf(m[1] as string);
    const target = href ? linkTarget(href) : null;
    if (!target) continue;
    const text = mailText(m[2] as string).trim();
    const shown = (text.match(EMAIL_TEXT) ?? text.match(URL_TEXT))?.[1];
    if (!shown || baseDomain(shown) === baseDomain(target.host)) continue;
    out.push(`link text "${text}" ${target.mail ? 'writes to' : 'opens'} ${target.host}`);
  }
  return out;
}

/** The domains a mail links to: from the HTML's links, or from the addresses in a plain-text mail. */
function linkHosts(html: string | undefined, plain: string | undefined): string[] {
  const hosts: string[] = [];
  if (html) {
    for (const m of blankComments(html).matchAll(LINK)) {
      const href = hrefOf(m[1] as string);
      const target = href ? linkTarget(href) : null;
      if (target) hosts.push(target.host);
    }
  } else if (plain) {
    for (const m of plain.matchAll(/https?:\/\/([^\s/>)\]:]+)/g)) hosts.push((m[1] as string).toLowerCase());
  }
  return [...new Set(hosts.map(baseDomain))].sort();
}

const cut = (s: string, n = 100): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function listed(items: string[]): string {
  const more = items.length > 3 ? ` and ${items.length - 3} more` : '';
  return `${items.slice(0, 3).join(', ')}${more}`;
}

/** guard.ts on one text, its flags named after where the text was: `ai-instructions (in hidden text): ...`. */
function guardFlags(text: string, where: string): string[] {
  if (!text.trim()) return [];
  return guard({ company: '', title: '', location: '', description: text, salary: null }).flags.map((f) => f.replace(/^([a-z-]+):/, `$1${where}:`));
}

/** Every check on one message: its HTML part when it has one, and its plain-text part. */
export function checkMail({ html, plain }: { html?: string; plain?: string }): MailCheck {
  const hidden = html ? hiddenParts(html) : [];
  const visible = html ? visibleText(html) : (plain ?? '');
  const onlyPlain = html && plain ? plainOnly(plain, visible) : [];
  const flags: string[] = [];
  if (hidden.length) {
    const n = hidden.length;
    flags.push(`hidden-text: ${n} part${n === 1 ? '' : 's'} the reader does not see: ${listed(hidden.map((h) => `${h.why} "${cut(h.text)}"`))}`);
  }
  flags.push(...guardFlags(visible, ''));
  flags.push(...guardFlags(hidden.map((h) => h.text).join('\n'), ' (in hidden text)'));
  if (html) flags.push(...guardFlags(markupText(html), ' (in markup the reader does not see)'));
  flags.push(...guardFlags(onlyPlain.join('\n'), ' (in the plain-text part only)'));
  if (onlyPlain.length) flags.push(`plain-only: the plain-text part says what the visible mail does not: ${listed(onlyPlain.map((s) => `"${cut(s)}"`))}`);
  flags.push(...(html ? linkMismatches(html) : []).map((m) => `link-mismatch: ${m}`));
  return { flags, linkHosts: linkHosts(html, plain) };
}

/**
 * Reads the mail-check files and deletes them, also when reading one fails, so no mail text stays on disk. Only files in
 * `dir`: a mistyped path elsewhere is refused before anything is read or deleted.
 */
export function readAndDelete(files: string[], dir: string): string[] {
  const root = resolve(dir);
  for (const f of files) {
    const rel = relative(root, resolve(f));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`mail-check reads only files in ${root}, not ${f}`);
  }
  try {
    return files.map((f) => readFileSync(f, 'utf8'));
  } finally {
    for (const f of files) rmSync(f, { force: true });
  }
}
