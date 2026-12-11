const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? m;
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

/** Plain text from posting HTML, including Greenhouse's entity-escaped HTML. */
export function htmlToText(html: string): string {
  const s = (/&lt;\/?[a-z]/i.test(html) ? decodeEntities(html) : html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<p\b[^>]*>/gi, '\n\n')
    .replace(/<\/(p|div|h[1-6]|ul|ol|tr|table|section|article|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(s)
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// UTF-8 bytes that were decoded as Latin-1 upstream, e.g. "â\u0080\u0099" for "’".
const MOJIBAKE = /[Â-ß][\u0080-¿]|[à-ï][\u0080-¿]{2}|[ð-ô][\u0080-¿]{3}/g;
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

export function fixMojibake(s: string): string {
  return s.replace(MOJIBAKE, (m) => {
    try {
      return strictUtf8.decode(Uint8Array.from(m, (c) => c.charCodeAt(0)));
    } catch {
      return m;
    }
  });
}

/** Lowercase that keeps Turkish dotted capitals matchable ("İ" becomes "i"). */
export const norm = (s: string): string => s.toLowerCase().replace(/̇/g, '');

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches any of the alternatives as whole words; Unicode-aware, so "çevirmen" works. */
export const words = (alternatives: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, 'u');

/** Keyword hits: 3 per keyword in the title, 1 per keyword found only in the description. */
export function relevance(title: string, description: string, keywords: string[]): number {
  const t = norm(title);
  const d = norm(description);
  let score = 0;
  for (const k of keywords) {
    const re = words(escapeRe(norm(k)));
    if (re.test(t)) score += 3;
    else if (re.test(d)) score += 1;
  }
  return score;
}

export function slug(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const COMPANY_SUFFIX = /[,.]?\s+(inc|llc|ltd|limited|gmbh|corp|corporation|plc|b\.?v|s\.?a|srl|ab|oy|a\.?ş)\.?$/i;

/** The same company and title from two sources count as one posting. */
export const dedupeKey = (company: string, title: string): string =>
  `${slug(company.trim().replace(COMPANY_SUFFIX, ''))}:${slug(title)}`;

/** Adds a city to a stored location list ("; " separated) unless it is there already, ignoring case. */
export function mergeLocations(stored: string, incoming: string): string {
  const have = stored.split('; ').map((l) => l.trim()).filter(Boolean);
  const add = incoming.trim();
  if (!add || have.some((l) => norm(l) === norm(add))) return stored;
  return [...have, add].join('; ');
}

export const unique = (xs: (string | null | undefined)[]): string[] => [
  ...new Set(xs.map((x) => x?.trim()).filter((x): x is string => !!x)),
];

/** ISO 8601 in UTC; a timestamp without a zone is taken as UTC. */
export function toIso(s: string | null | undefined): string | null {
  if (!s) return null;
  const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(hasZone ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
