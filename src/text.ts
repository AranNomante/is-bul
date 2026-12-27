import { decodeEntities, escapeTail, htmlText, stripHidden } from './html.ts';

export { decodeEntities };

/**
 * Plain text from posting HTML, including Greenhouse's entity-escaped HTML. What a reader of the page does not see
 * (comments, elements hidden by style or attribute, script, style and template content) is left out: it costs tokens and
 * is where a line addressed to an AI would hide.
 */
export function htmlToText(html: string): string {
  // With tags of its own, "&lt;T&gt;" is text the reader sees, not escaped HTML.
  const escaped = !/<\/?[a-z]/i.test(html) && /&lt;\/?[a-z]/i.test(html);
  return htmlText(stripHidden(escapeTail(escaped ? decodeEntities(html) : html)));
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

/** Lowercase that keeps Turkish capitals matchable: "İ", "I" and "ı" all become "i", so "YAZILIM" is "Yazılım". `words` folds its terms the same way. */
export const norm = (s: string): string => s.toLowerCase().replace(/̇/g, '').replace(/ı/g, 'i');

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches any of the alternatives as whole words in text that went through `norm`; Unicode-aware, so "çevirmen" works. */
export const words = (alternatives: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.replace(/ı/g, 'i')})(?![\\p{L}\\p{N}])`, 'u');

// Lines that never decide a score: equal-opportunity, privacy and accommodation notices, ATS tracking tags.
const BOILERPLATE =
  /equal (?:employment )?opportunit|without regard to|reasonable accommodation|e-verify|privacy (?:notice|policy|statement)|kvkk|kişisel verilerin korunması|aydınlatma metni|fırsat eşitliği|#li-[a-z0-9]+/i;
// Lines that usually hold what triage scores: requirements, seniority, location and work model, contract and pay.
const KEY_LINE = words(
  String.raw`requirements?|qualifications?|must|required|experience|years?|skills?|proficien\w*|degree|nice to have|bonus|location|turkey|türkiye|(?:work|working|live|living|based|located|hire|hiring|candidates|applicants)[^.]{0,20} (?:anywhere|any country|worldwide|globally|emea|europe)|remote|hybrid|on-?site|office|time ?zones?|visa|sponsor\w*|work (?:permit|authori[sz]ation)|relocat\w*|contract\w*|full[- ]time|part[- ]time|salary|compensation|nitelik\w*|aranan|deneyim\w*|tecrübe\w*|yıl|lokasyon|konum|uzaktan|hibrit|ofis\w*|maaş`,
);

/**
 * A posting's text for triage, at most about `chars` long. Boilerplate lines (equal opportunity, privacy, accommodation,
 * tracking tags) go first; if it is still too long, it keeps the opening two thirds of the room, then the later lines that
 * name requirements, location, work model or pay, in their order. "[...]" marks each gap.
 */
export function excerpt(text: string, chars: number): string {
  // A posting may be one long line: by sentence, so that one notice does not take the rest with it.
  const lines = text.split('\n').flatMap((l) => (l.length > 1000 || l === text ? l.split(/(?<=[.!?])\s+/) : [l])).filter((l) => !BOILERPLATE.test(l));
  const whole = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (whole.length <= chars) return whole;
  const out: string[] = [];
  let used = 0;
  let i = 0;
  for (; i < lines.length && used + (lines[i] as string).length + 1 <= (chars * 2) / 3; i++) {
    out.push(lines[i] as string);
    used += (lines[i] as string).length + 1;
  }
  // An opening line longer than the room for the opening: cut it, as a plain cut would.
  if (!out.some((l) => l.trim())) return `${whole.slice(0, chars)} [...]`;
  let gap = false;
  for (; i < lines.length; i++) {
    const line = lines[i] as string;
    if (!line.trim()) continue;
    if (KEY_LINE.test(norm(line)) && used + line.length + 7 <= chars) {
      if (gap) out.push('[...]');
      out.push(line);
      used += line.length + 7;
      gap = false;
    } else {
      gap = true;
    }
  }
  if (gap) out.push('[...]');
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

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

const COMPANY_SUFFIX = /[,.]?[\s-]+(inc|llc|ltd|limited|gmbh|corp|corporation|plc|b\.?v|s\.?a|srl|ab|oy|a\.?ş)\.?$/i;

// `slug` drops the signs that tell C, C++ and C# apart.
const LANGUAGE_SIGNS: [RegExp, string][] = [[/\bc\+\+/gi, 'c plus plus'], [/\b([cf])#/gi, '$1 sharp']];

/** The note `alive` leaves on a posting it closed (the reasons in src/sources/alive.ts, after "<date> closed: "), as the last line of `notes`. */
export const closedByAlive = (notes: string): boolean =>
  /^\S+ closed: (?:HTTP (?:404|410) from|no longer on the Ashby board|kariyer\.net says|freehire marks it)/.test(notes.trimEnd().split('\n').at(-1) as string);

/** One company under the names its boards give it: "Acme Inc.", "Acme (owner of Globex)" and "Acme - Hiring Worldwide" are all "acme". */
const companyKey = (company: string): string => slug((company.trim().split(/\s+[-–—|(]/)[0] as string).replace(COMPANY_SUFFIX, ''));

/** Keys of employers that hide their name, or whose name was not found: two of them are not one company, nor their postings with one title one posting. */
export const UNNAMED = /^(?:|unknown|gizli(?:-firma|-sirket)?|confidential(?:-company)?|stealth(?:-startup|-company|-mode)?)(?::|$)/;

/** Whether two names are one company's, also when one is the longer form of the other: "Acme" and "Acme Labs". */
export function sameCompany(a: string, b: string): boolean {
  const [short, long] = [companyKey(a), companyKey(b)].sort((x, y) => x.length - y.length) as [string, string];
  return !UNNAMED.test(short) && (short === long || (short.length >= 3 && long.startsWith(`${short}-`)));
}

/** The same company and title from two sources count as one posting. */
export const dedupeKey = (company: string, title: string): string =>
  `${companyKey(company)}:${slug(LANGUAGE_SIGNS.reduce((t, [re, name]) => t.replace(re, name), title))}`;

/** Adds a city to a stored location list ("; " separated) unless it is there already, ignoring case. */
export function mergeLocations(stored: string, incoming: string): string {
  const parts = [...stored.split('; '), ...incoming.split('; ')].map((l) => l.trim()).filter(Boolean);
  return parts.filter((l, i) => parts.findIndex((p) => norm(p) === norm(l)) === i).join('; ');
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

/** An address in running text, its domain captured: "grace.o'hopper@acme.com", but not the quote before one or the dash after it.
 * At most 64 characters before the @, as in the standard: without a limit a long run of letters and dots takes minutes. */
export const EMAIL = /\w[\w.+'-]{0,63}@((?:[\w-]+\.)+[a-z]{2,})/gi;
// Addresses a posting prints for something else: accommodation requests, privacy, fraud reports, agencies.
const NOT_HIRING = /accommodat|accessib|adjustment|disabilit|privacy|gdpr|kvkk|data[ .-]?protection|protección|compliance|fraud|scam|phishing|agenc(?:y|ies)|benefits|(?:^|\s)(?:legal|support|security|no-?reply)@/i;
// What a posting says around the address it takes applications or questions about the role at.
const HIRING = /\b(?:apply|application|resume|cv|hiring|recruit\w*|position|role|get in touch|reach out|contact|email|e-mail|send|talk|jobs?|careers?)\b|başvur|özgeçmiş|(?:^|[\s:(])(?:ik|kariyer|jobs?|careers?|hr|hiring|talent|recruiting|apply)@/i;

// What a posting says around an address that takes no applications: before it, or in the rest of its sentence and the next one.
// "Do not send a cover letter" or "do not apply via LinkedIn" says nothing against the address.
const DO_NOT = String.raw`\b(?:do not|don['’]t|never) `;
const SEND_CV = String.raw`(?:send|submit|e-?mail) (?:us )?(?:your |any )?(?:cvs?|resumes?|applications?)`;
const THIS_ADDRESS = '(?:this|that) (?:e-?mail address|e-?mail|address)';
const NO_CV_BEFORE = new RegExp(`${DO_NOT}(?:${SEND_CV}|apply|use)(?: by e-?mail)?(?: to| at)?\\s*$|\\b(?:unable to|cannot|not) (?:consider|accept) (?:cvs|resumes|applications) (?:sent )?(?:to us )?(?:by|via|through) e-?mail\\b`, 'i');
const NO_CV_AFTER = new RegExp(`^[^.!?\\n]{0,40}(?:[.!?)\\s]+(?:please )?)?${DO_NOT}(?:${SEND_CV}(?: to ${THIS_ADDRESS})?\\s*(?:[.,;!?)\\n]|$)|use ${THIS_ADDRESS} (?:to apply|for applications))`, 'i');

/** The address the posting itself gives for applications or questions about the role, or null. */
export function hiringEmail(text: string): string | null {
  for (const m of text.matchAll(EMAIL)) {
    const before = text.slice(Math.max(0, m.index - 160), m.index);
    // Only the address's own sentence and the one before it: a footer's privacy notice may follow.
    const near = `${before.split(/(?<=[.!?\n])\s+/).slice(-2).join(' ')}${m[0]}`;
    if (HIRING.test(near) && !NOT_HIRING.test(near) && !NO_CV_BEFORE.test(near.slice(0, -m[0].length)) && !NO_CV_AFTER.test(text.slice(m.index + m[0].length))) return m[0];
  }
  return null;
}
