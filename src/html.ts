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
// What follows a tag's name, up to its ">"; one inside a quoted value does not end the tag.
const QUOTED = String.raw`=\s*(?:"[^"]*"|'[^']*')`;
export const ATTRS = String.raw`(?:[^>=]|${QUOTED}|(?!${QUOTED})=)*`;
export const OPEN_TAG = new RegExp(String.raw`<([a-z][a-z0-9]*)\b(${ATTRS})>`, 'gi');
// Elements whose content is text no page shows. Text left loose in a head does show: browsers move it into the body.
export const RAW_TEXT = new RegExp(String.raw`<(script|style|title|template)\b${ATTRS}>([\s\S]*?)<\/\1\s*>`, 'gi');
const LIST_ITEM = new RegExp(String.raw`<li\b${ATTRS}>`, 'gi');
const PARAGRAPH = new RegExp(String.raw`<p\b${ATTRS}>`, 'gi');
// Opening tags that start a new line, with the line break before them when there is one already.
const BLOCK_TAG = String.raw`<(?:div|tr|h[1-6]|table|section|article|blockquote|pre|hr)\b${ATTRS}>`;
const BLOCKS = new RegExp(String.raw`(\n[ \t]*)?${BLOCK_TAG}(?:\s*${BLOCK_TAG})*`, 'gi');
/** The end of a table cell, a space in plain text: without one, the words of two cells would be one. */
const CELL_END = /<\/t[dh]\s*>/gi;
const ANY_TAG = new RegExp(`<(?!>)${ATTRS}>`, 'g');

/** A tag's attributes in their order, names in lowercase, values with or without quotes and decoded. */
export const attributes = (attrs: string): [string, string][] =>
  [...attrs.matchAll(/([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map((m) => [(m[1] as string).toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')]);

/** An attribute's value, or undefined; of two with one name a browser reads the first. */
export const attribute = (attrs: string, name: string): string | undefined => attributes(attrs).find(([n]) => n === name)?.[1];

/** HTML as plain text, without comments and the content of script, style, title and template elements. */
export function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(COMMENT, '')
      .replace(RAW_TEXT, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/li>(?!\s*<(?:li\b|\/))/gi, '\n')
      .replace(LIST_ITEM, '\n- ')
      .replace(/<\/(p|div|h[1-6]|ul|ol|dt|dd|tr|table|section|article|blockquote|pre)>/gi, '\n')
      .replace(BLOCKS, (_, lineBreak?: string) => lineBreak ?? '\n')
      .replace(PARAGRAPH, '\n\n')
      .replace(CELL_END, ' ')
      .replace(ANY_TAG, ''),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    // "<li><p>" leaves a bullet alone on its line.
    .replace(/^-\n+(?!-)/gm, '- ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Why an element's attributes hide it from the reader, or null. */
function hidingReason(attrs: string): string | null {
  if (attribute(attrs, 'hidden') !== undefined) return 'hidden attribute';
  const style = (attribute(attrs, 'style') ?? '').toLowerCase();
  if (/display\s*:\s*none/.test(style)) return 'display:none';
  if (/visibility\s*:\s*hidden/.test(style)) return 'visibility:hidden';
  if (/(?:^|[;\s])opacity\s*:\s*0*(?:\.0*)?\s*(?:[;!]|$)/.test(style)) return 'opacity 0';
  // Zero in any unit, or at most 1px or 1pt; 1em, 1rem and 0.8em are ordinary sizes.
  if (/font-size\s*:\s*(?:0+(?:\.0+)?(?:px|pt|em|rem|%)?|0?\.\d+(?:px|pt)|1(?:\.0+)?(?:px|pt))\s*(?:[;!]|$)/.test(style)) return 'font size 0 or 1';
  if (/mso-hide\s*:\s*all/.test(style)) return 'mso-hide';
  if (/max-height\s*:\s*0(?:px)?\s*(?:[;!]|$)/.test(style)) return 'max-height 0';
  if (/(?:left|top|text-indent)\s*:\s*-\d{3,}/.test(style)) return 'off screen';
  const fontColor = attribute(attrs, 'color')?.trim().toLowerCase();
  const white =
    /(?:^|[;\s])color\s*:\s*(?:#fff(?:fff)?\b|white\b|rgba?\(\s*255\s*,\s*255\s*,\s*255)/.test(style) ||
    fontColor === '#fff' ||
    fontColor === '#ffffff' ||
    fontColor === 'white';
  // A button sets its own background; white text without one reads as hidden on the usual white page.
  if (white && !/background/.test(style)) return 'white text';
  return null;
}

// A browser takes no notice of the "/" in <div/>: what follows is inside it. In SVG and Office's own tags it does end the element.
const NEVER_EMPTY = /^(?:a|b|i|u|em|strong|small|font|span|div|p|section|article|center|table|tbody|tr|td|th|ul|ol|li|h[1-6]|pre|blockquote)$/;
const isEmpty = (tag: string, name: string): boolean => tag.endsWith('/>') && !NEVER_EMPTY.test(name);

/** Where the element opened before `from` ends: after its matching closing tag, or at the end of the HTML. */
function elementEnd(html: string, tag: string, from: number): number {
  if (tag === 'p') {
    // A paragraph may go without its closing tag: the next block ends it.
    const at = html.slice(from).search(/<\/p\s*>|<\/?(?:p|div|section|article|center|table|td|th|ul|ol|li|h[1-6]|pre|blockquote|hr|body)\b/i);
    return at < 0 ? html.length : from + at;
  }
  const re = new RegExp(String.raw`<(/?)${tag}\b${ATTRS}>`, 'gi');
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) {
      depth--;
      if (depth === 0) return m.index + m[0].length;
    } else if (!isEmpty(m[0], tag)) depth++;
  }
  return html.length;
}

/** The HTML with each "<" after the last ">" escaped: it opens no tag, but would make every tag pattern read on to the end. */
export function escapeTail(html: string): string {
  const end = html.lastIndexOf('>') + 1;
  return html.slice(0, end) + html.slice(end).replaceAll('<', '&lt;');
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
    if (VOID.has(name) || name === 'script' || name === 'style' || isEmpty(m[0], name)) continue;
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
