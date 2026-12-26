/**
 * HTML helpers shared by posting text (`htmlToText` in text.ts) and mail checks (mail.ts): entities, plain text, and the
 * parts of a page its reader does not see (hidden by style or attribute, comments). Imports nothing from the project, so
 * text.ts and mail.ts can both use it.
 */

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»',
  ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·', deg: '°', times: '×',
  copy: '©', reg: '®', trade: '™', euro: '€', pound: '£',
  ccedil: 'ç', Ccedil: 'Ç', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', auml: 'ä', eacute: 'é',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== '#') return NAMED[e] ?? NAMED[e.toLowerCase()] ?? m;
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

/** A part of the HTML its reader does not see. */
export interface Hidden {
  start: number;
  end: number;
  text: string;
  why: string;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
export const COMMENT = /<!--([\s\S]*?)-->/g;
export const OPEN_TAG = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
// Elements whose content is text no page shows. Text left loose in a head does show: browsers move it into the body.
export const RAW_TEXT = /<(script|style|title|template)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;

/** HTML as plain text, without comments and the content of script, style, title and template elements. */
export function htmlText(html: string): string {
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
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Why an element's attributes hide it from the reader, or null. */
function hidingReason(attrs: string): string | null {
  // The attribute itself, not the word inside another attribute's value (class="a hidden b").
  if (/\shidden(?=[\s>=/]|$)/i.test(attrs.replace(/"[^"]*"|'[^']*'/g, '""'))) return 'hidden attribute';
  const m = attrs.match(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const style = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
  if (/display\s*:\s*none/.test(style)) return 'display:none';
  if (/visibility\s*:\s*hidden/.test(style)) return 'visibility:hidden';
  if (/(?:^|[;\s])opacity\s*:\s*0*(?:\.0*)?\s*(?:[;!]|$)/.test(style)) return 'opacity 0';
  // Zero in any unit, or at most 1px or 1pt; 1em, 1rem and 0.8em are ordinary sizes.
  if (/font-size\s*:\s*(?:0+(?:\.0+)?(?:px|pt|em|rem|%)?|0?\.\d+(?:px|pt)|1(?:\.0+)?(?:px|pt))\s*(?:[;!]|$)/.test(style)) return 'font size 0 or 1';
  if (/mso-hide\s*:\s*all/.test(style)) return 'mso-hide';
  if (/max-height\s*:\s*0(?:px)?\s*(?:[;!]|$)/.test(style)) return 'max-height 0';
  if (/(?:left|top|text-indent)\s*:\s*-\d{3,}/.test(style)) return 'off screen';
  const fontColor = attrs.match(/\scolor\s*=\s*["']?\s*(#?\w+)/i)?.[1]?.toLowerCase();
  const white =
    /(?:^|[;\s])color\s*:\s*(?:#fff(?:fff)?\b|white\b|rgba?\(\s*255\s*,\s*255\s*,\s*255)/.test(style) ||
    fontColor === '#fff' ||
    fontColor === '#ffffff' ||
    fontColor === 'white';
  // A button sets its own background; white text without one reads as hidden on the usual white page.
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
export const blankComments = (html: string): string => html.replace(COMMENT, (c) => ' '.repeat(c.length));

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
    const text = htmlText(src.slice(m.index + m[0].length, end)).replace(/\s+/g, ' ').trim();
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

/** Text in an HTML page or mail that its reader does not see, in the order it appears. */
export function hiddenParts(html: string): Hidden[] {
  return [...hiddenElements(html), ...hiddenComments(html)].sort((a, b) => a.start - b.start);
}

/** The HTML without what its reader does not see: comments blanked, hidden elements taken out. */
export function stripHidden(html: string): string {
  const src = blankComments(html);
  let out = '';
  let at = 0;
  for (const h of hiddenElements(html)) {
    out += src.slice(at, h.start);
    at = h.end;
  }
  return out + src.slice(at);
}
