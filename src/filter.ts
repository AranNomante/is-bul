import { LANES } from './evals.ts';
import { escapeRe, norm, relevance, words } from './text.ts';
import type { BlockedCountry, Config, Lane, RawJob } from './types.ts';

/** Title rules from config.json: per lane, regex alternatives matched as whole words; `excludeTitles` drops a title first. */
export type LaneRules = Pick<Config, 'lanes' | 'excludeTitles'>;

const compiled = new WeakMap<LaneRules, { lanes: [Lane, RegExp][]; exclude: RegExp | null }>();
function compile(rules: LaneRules): { lanes: [Lane, RegExp][]; exclude: RegExp | null } {
  let c = compiled.get(rules);
  if (!c) {
    c = {
      // A lane with no terms is turned off, and no `excludeTitles` drops nothing: an empty alternation matches nearly every title.
      lanes: (LANES as Lane[]).filter((lane) => rules.lanes[lane].length > 0).map((lane) => [lane, words(rules.lanes[lane].join('|'))]),
      exclude: rules.excludeTitles.length ? words(rules.excludeTitles.join('|')) : null,
    };
    compiled.set(rules, c);
  }
  return c;
}

// Gigs that train a model are easy-lane work even when they name an engineering role.
const AI_GIG = words(String.raw`ai (qa )?(trainer|tutor)|llm trainer|ai task auditor`);
// Languages a posting may ask for, one entry each: the English name (as in config.json's `languages`) first, then other names.
const LANGUAGES = [
  'afrikaans', 'albanian', 'american sign', 'amharic', 'arabic|arapça', 'armenian', 'asturian', 'aymara',
  'azerbaijani|azeri', 'bangla', 'basque', 'belarusian', 'bengali', 'bosnian', 'british sign', 'bulgarian', 'burmese',
  'cantonese', 'catalan', 'chinese|çince', 'creole', 'croatian', 'czech', 'danish', 'dutch', 'estonian', 'filipino',
  'finnish', 'flemish', 'french|fransızca', 'fulah', 'galician', 'georgian', 'german|almanca', 'greek', 'guaran[ií]',
  'gujarati', 'hausa', 'hebrew', 'hindi', 'hungarian', 'icelandic', 'igbo', 'indonesian', 'italian|italyanca',
  'japanese|japonca', 'javanese', 'kabuverdianu', 'kannada', 'kaqchikel', 'kazakh', 'khmer', "k['’]iche",
  'kinyarwanda', 'korean', 'kurdish', 'kyrgyz', 'lao', 'latvian', 'lithuanian', 'luo', 'luxembourgish', 'macedonian',
  'malay', 'malayalam', 'maltese', 'mandarin', 'm[aā]ori', 'mapudungun', 'marathi', 'mayan', 'mongolian', 'nahuatl',
  'nepali', 'norwegian', 'occitan', 'oromo', 'pashto', 'persian|farsi', 'polish', 'portuguese', 'punjabi', 'romanian',
  'russian|rusça', 'serbian', 'sinhala', 'slovak', 'slovene', 'slovenian', 'somali', 'spanish|ispanyolca', 'swahili',
  'swedish', 'tagalog', 'taiwanese', 'tajik', 'tamil', 'telugu', 'thai', 'tigrinya', 'ukrainian', 'umbundu', 'urdu',
  'uyghur', 'uzbek', 'vietnamese', 'welsh', 'wolof', 'xhosa', 'yoruba', 'zulu', 'turkish|türkçe', 'english|ingilizce',
];

/** Whether a title names a language outside `spoken`, the languages in config.json. */
export function needsOtherLanguage(title: string, spoken: string[]): boolean {
  const other = LANGUAGES.filter((l) => !spoken.includes(l.split('|')[0] as string));
  return words(other.join('|')).test(norm(title));
}

/**
 * The lane a title suggests, first match in lane order (core, diploma, easy);
 * `extra` (e.g. the start of an HN post) is searched when the title says nothing.
 */
export function laneHint(title: string, rules: LaneRules, extra = ''): Lane | null {
  const { lanes, exclude } = compile(rules);
  const match = (text: string): Lane | undefined => lanes.find(([, re]) => re.test(text))?.[0];
  const t = norm(title);
  if (exclude?.test(t)) return null;
  if (AI_GIG.test(t)) return lanes.some(([lane]) => lane === 'easy') ? 'easy' : null;
  return match(t) ?? match(norm(extra)) ?? null;
}

// Turkish cities a location may name.
const TR_CITIES = String.raw`istanbul|ankara|izmir|antalya|bursa|kocaeli|gebze|eskişehir`;
// Places that on their own make a posting reachable from Turkey ("tr" is Lever's country code).
const LOC_OPEN = words(
  String.raw`anywhere|worldwide|world-wide|global(ly)?|emea|europe|european|eu|cet|cest|eet|international|turkey|türkiye|turkiye|tr|${TR_CITIES}`,
);
const LOC_REMOTE = words(String.raw`remote|remotely|distributed|wfh|work from home|home office|uzaktan`);
// Without one of the open places above, these usually exclude a candidate living in Turkey:
// other countries and regions, Lever's country codes, US states and time zones, big cities abroad.
const LOC_CLOSED = words(
  String.raw`us|usa|u\.s\.?|united states|canada|north america|south america|central america|americas|amer|namer|noram|latam|latin america|apac|asia|asia pacific|anz|oceania|india|australia|new zealand|brazil|mexico|argentina|chile|colombia|peru|uruguay|costa rica|japan|china|hong kong|taiwan|korea|south korea|singapore|vietnam|indonesia|malaysia|thailand|philippines|pakistan|bangladesh|sri lanka|uk|united kingdom|england|scotland|wales|ireland|germany|france|spain|netherlands|poland|portugal|italy|sweden|norway|denmark|finland|iceland|switzerland|austria|belgium|luxembourg|czechia|czech republic|slovakia|slovenia|hungary|romania|bulgaria|greece|croatia|serbia|estonia|latvia|lithuania|ukraine|cyprus|malta|russia|kazakhstan|israel|uae|united arab emirates|dubai|qatar|saudi arabia|egypt|morocco|nigeria|kenya|ghana|south africa|gb|ca|fr|nl|pl|pt|dk|fi|ie|au|br|mx|jp|sg|ae|est|edt|pst|pdt|california|texas|florida|colorado|massachusetts|illinois|virginia|new jersey|north carolina|utah|arizona|oregon|ohio|michigan|minnesota|pennsylvania|maryland|washington|new york|nyc|san francisco|bay area|seattle|austin|boston|chicago|los angeles|denver|atlanta|miami|dallas|houston|philadelphia|portland|san diego|san jose|palo alto|mountain view|menlo park|toronto|vancouver|montreal|london|berlin|munich|hamburg|paris|amsterdam|dublin|madrid|barcelona|lisbon|warsaw|prague|stockholm|copenhagen|oslo|helsinki|zurich|vienna|brussels|bucharest|tel aviv|bangalore|bengaluru|hyderabad|pune|tokyo|seoul|sydney|melbourne|sao paulo|são paulo|mexico city|buenos aires|bogota|bogotá|cape town|lagos|nairobi|cairo`,
);
// "City, ST" addresses in the US.
const US_STATE_CODE = /,\s*(?:al|ak|az|ca|co|ct|dc|fl|ga|il|ma|md|mi|mn|nc|nj|ny|oh|pa|tx|ut|va|wa)(?![\p{L}\p{N}])/u;

/** The Turkish cities the owner can work in: `TR_CITIES` holds only the biggest ones, and the home city may be another. */
export const ownCities = (config: Pick<Config, 'homeCity' | 'onsiteCities'>): string[] => [config.homeCity, ...(config.onsiteCities ?? [])].filter(Boolean);

export function keepLocation(location: string, remote: boolean | null, cities: string[] = []): boolean {
  const full = norm(location.replace(/https?:\/\/\S+/g, ' '));
  // Without freehire's guess: of 302 triaged postings that only the guess let through, 1 scored apply and none was applied to.
  const loc = full.replace(OPEN_TO_MANY, '').replace(OPEN_ELSEWHERE, '');
  if (LOC_OPEN.test(loc)) return true;
  if (cities.length && words(cities.map((c) => escapeRe(norm(c))).join('|')).test(loc)) return true;
  if (OPEN_ELSEWHERE.test(full)) return false;
  return (remote === true || LOC_REMOTE.test(loc)) && !LOC_CLOSED.test(loc) && !US_STATE_CODE.test(loc);
}

// A work model named in the location, for sources without a remote flag ("Istanbul (Hybrid)"; kariyer.net adds "İş Yerinde").
const LOC_ONSITE = words(String.raw`on-?site|in[- ]office|office[- ]based|hybrid|hibrit|iş yerinde`);
const TR_CITY = words(TR_CITIES);
// What freehire adds to a posting open to many countries (src/sources/freehire.ts), in rows stored before 0.6.1 too: no place of
// work. A merged duplicate's city may follow it.
const OPEN_TO_MANY = /;\s*(?:open to turkey|freehire's guess: turkey) and \d+ other countries/;
// The same for a posting it reads as open in a few countries, none of them Turkey ("freehire's guess: DE, AT only").
const OPEN_ELSEWHERE = /;\s*freehire's guess: ([a-z]{2}(?:, [a-z]{2})*) only/;
export const COUNTRY_NAME = new Intl.DisplayNames(['en'], { type: 'region' });

/**
 * An on-site or hybrid posting in a Turkish city that is not on `onsiteCities` (config.json): the source's remote flag says
 * not remote, or the location names an on-site or hybrid work model and no remote one. Without `onsiteCities` nothing is
 * dropped, and an empty list drops every one that names a Turkish city. A location that names no city (only "Türkiye"), or
 * a place abroad, is left to the evaluation: on-site work abroad depends on visa and relocation terms in the text.
 */
export function onsiteElsewhere(job: Pick<RawJob, 'location'> & Partial<Pick<RawJob, 'source' | 'remote'>>, cities?: string[]): boolean {
  if (!cities) return false;
  const place = norm(job.location).replace(OPEN_TO_MANY, '');
  const onsite = job.remote === false || (job.remote !== true && LOC_ONSITE.test(place) && !LOC_REMOTE.test(place));
  // kariyer.net lists postings in Turkey only, by city.
  const turkishCity = job.source === 'kariyer' || (TR_CITY.test(place) && !LOC_CLOSED.test(place));
  if (!onsite || !turkishCity) return false;
  return !(cities.length && words(cities.map((c) => escapeRe(norm(c))).join('|')).test(place));
}

/** Postings first published longer ago than this are left out, but on `OWN_BOARDS`: mostly evergreen or ghost listings. */
export const MAX_AGE_DAYS = 60;

/** The watched companies' own boards, which list open roles only: there an old posting is still open, so its age drops nothing. */
export const OWN_BOARDS: string[] = ['greenhouse', 'lever', 'ashby'] satisfies RawJob['source'][];

/** How long a posting may be missing from its company's own board before it counts as closed: a board may fail for a few days. */
export const OFF_BOARD_DAYS = 7;

export function isStale(postedAt: string | null, now = Date.now(), maxDays = MAX_AGE_DAYS): boolean {
  if (!postedAt) return false;
  const t = Date.parse(postedAt);
  return Number.isFinite(t) && now - t > maxDays * 86_400_000;
}

// What may follow a blocked name in the company field: legal forms and brand suffixes ("Mercor, Inc.", "Outlier AI", "Turing.com",
// "Acme Yazılım Anonim Şirketi").
const COMPANY_TAIL = String.raw`(?:[\s,]+(?:inc|llc|ltd|limited|gmbh|corp|corporation|co|ai|hq)\.?|[\s,]+(?:(?:yazilim|teknoloji|bilişim)\p{L}* )*(?:(?:anonim|limited) şirketi|a\.?ş\.?|ltd\.? ?şti\.?)|\.(?:ai|com|io))*`;
// The end of the company name: the end of the field, or a separator before more text, as in an HN post's first line
// ("Acme / Globex – Senior Node.js Engineer – Remote") or a board's name ("Acme_Managed_Posts"); a plain space is not one ("Prolific Machines").
const COMPANY_END = String.raw`(?:$|\s*[|/–—(_]|\s+-\s)`;
// Top-level domains of a company's own site; "turing" in turing.ac.uk (a research institute) is not Turing.
const SITE_TLD = String.raw`(?:com|io|ai|co|net|org|app|dev|tech)`;

/**
 * A company on `blockedCompanies`: the whole company name, give or take a legal form ("Prolific Machines" and
 * "The Alan Turing Institute" are other companies) and up to a separator ("Acme / Globex – ..."), or the posting's
 * URL host: the name as the label before a site TLD (`work.mercor.com` for Mercor) or the whole domain (`lemon.io` for
 * Lemon.io), so "Appen" does not catch happening.com.
 */
export function isBlocked(job: Pick<RawJob, 'company' | 'url'>, blocked: string[] = []): boolean {
  if (!blocked.length) return false;
  const names = blocked.map((b) => escapeRe(norm(b))).join('|');
  if (new RegExp(`^(?:${names})${COMPANY_TAIL}${COMPANY_END}`, 'u').test(norm(job.company).trim())) return true;
  let host = '';
  try {
    host = new URL(job.url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return blocked.some((b) => {
    const name = norm(b).replace(/\s+/g, '');
    const label = escapeRe(name.replace(/[^\p{L}\p{N}]+/gu, ''));
    return new RegExp(`(?:^|\\.)${label}\\.${SITE_TLD}$`).test(host) || host === name || host.endsWith(`.${name}`);
  });
}

// Postings that screen applicants with an AI interviewer. A company that builds such products names them ("our AI recruiter",
// "an AI interview platform") without screening its own applicants that way, so product nouns do not count.
const AI_PRODUCT = String.raw`platform|product|products|tool|tools|software|solution|solutions|company|startup|technology|assistant|agents?|market|space|industry`;
const AI_INTERVIEW = words(
  String.raw`ai[- ](?:powered |led |driven |based |conducted )?(?:video |voice )?(?:interviews?|screening interview|screening call)(?! (?:${AI_PRODUCT})(?![\p{L}\p{N}]))|(?:interview|interviewed) (?:by|with) (?:our |an )?ai(?: interviewer| recruiter| agent)?`,
);

export function hasAiInterview(description: string): boolean {
  return AI_INTERVIEW.test(norm(description));
}

// Countries and unions abroad, as a permit demand names them; Turkey is not one of them.
const ABROAD = String.raw`(?:the )?(?:eu|e\.u\.|european union|eea|uk|u\.k\.|united kingdom|us|u\.s\.|usa|united states|canada|germany|poland|france|spain|portugal|italy|netherlands|ireland|switzerland|romania|australia|india|israel|brazil|greece|denmark|sweden|norway|finland|austria|belgium|czechia|czech republic|hungary|bulgaria|ukraine|serbia|croatia|estonia|latvia|lithuania)`;
// A demand for the right to work, residence or citizenship there. Of 43 stored postings it matched, triage had rated none eligible
// (of 380 eligible ones, 2026-12-17).
const FOREIGN_PERMIT = new RegExp(words(
  String.raw`(?:authori[sz]ed|eligible|permitted|entitled|right|authori[sz]ation|permit|eligibility) to work in ${ABROAD}|${ABROAD} (?:work (?:permit|authori[sz]ation|visa)|citizen(?:ship)?|residency|residence|passport)|(?:must|should|need to|required to|are you) (?:be |currently )*(?:based|located|resid(?:e|ing)|living|live) in ${ABROAD}(?! ?(?:time|or (?:europe|emea|turkey)))`,
), 'gu');
// "Based in Poland, Romania or Turkey": the same sentence lists Turkey too. "We cannot hire in Turkey" and "our Turkey team" are no
// list items, and the full stop of "U.K." ends no sentence.
const OR_TURKEY = /^(?:(?!(?<!\.[a-z])[.;?!] ).)*(?:[,\/&]|(?<!\p{L})(?:or|and)(?: (?:anywhere )?(?:in|from))?)\s*(?:turkey|türkiye|turkiye)(?![\p{L}-])/u;
// "EU work permit not required", "a US visa isn't needed".
const NOT_NEEDED = /^(?: is| are|:)?(?: not|n['’]t) (?:required|needed|necessary)/;
const NEGATED = /(?:\b(?:no|not|without)|n['’]t)\b[^.;?!]{0,25}$/;

/** Whether a posting or a form question asks for the right to work, residence or citizenship in a country other than Turkey. */
export function needsForeignPermit(text: string): boolean {
  // A new line ends a sentence too: a heading or a list item often has no full stop.
  const t = norm(text).replace(/\s*\n\s*/g, '. ').replace(/\s+/g, ' ');
  let waived = -1;
  for (const m of t.matchAll(FOREIGN_PERMIT)) {
    const end = m.index + m[0].length;
    // A "no" holds for the rest of its sentence: "no US work permit or EU citizenship needed".
    if (NEGATED.test(t.slice(0, m.index)) || (waived >= 0 && !/[.;?!] /.test(t.slice(waived, m.index)))) waived = end;
    else if (!OR_TURKEY.test(t.slice(end)) && !NOT_NEEDED.test(t.slice(end))) return true;
  }
  return false;
}

// Jobgether opens a posting with "the offer is available from: Europe, EMEA, Poland": the regions only say where the countries lie.
const AVAILABLE_FROM = /offer is available from:([^\n]*)/;
const REGION = /^(?!south africa$)(?:(?:(?:north|south|east|west|central|southeast|northern|southern|eastern|western|latin|sub-saharan) )*(?:europe|asia|africa|america)|americas|european union|eu|emea|apac|asia pacific|latam|mena|middle east|oceania|)$/;
// What opens a posting wider: Turkey, or work from anywhere. "Customers worldwide", "available in any country" and "anywhere in Poland" do not.
const OPEN_WIDER = words(
  String.raw`turkey|türkiye|turkiye|(?:available(?: from)?|(?:location|candidates|applicants|work|working|live|living|based|located|remote|remotely|hire|hiring)(?: from| in)?)[ :,(–-]+(?:any(?:where| location| country)(?! (?:with)?in (?!the world|europe|emea))|worldwide|globally)`,
);

/** Whether a posting's "available from" header names countries abroad only, and nothing in the text opens it wider. */
export function limitedAbroad(text: string): boolean {
  const t = norm(text);
  const places = AVAILABLE_FROM.exec(t)?.[1]?.replace(/\.(?:\s.*)?$/, '').split(',').map((p) => p.trim()) ?? [];
  return places.some((p) => !REGION.test(p)) && !opensWider(text);
}

// Where the work can be done from: "remote across EMEA", "based anywhere in Europe". "Customers based in Europe" matches too; triage reads on.
const OPEN_REGION = words(
  String.raw`(?:location|candidates|applicants|work|live|living|based|located|remote|remotely|hire|hiring)(?: (?:from|in|within|across|throughout|anywhere))*[ :,(–-]+(?:emea|europe)`,
);

// A perk, not the place of work: "work from anywhere up to 3 weeks a year", "30 days of work from anywhere program".
const PERK_TIME = String.raw`(?:\d+|one|two|three|four|five|six|eight)[- ](?:working )?(?:day|week|month)s?(?!\p{L})`;
// "5 days a week" and "6-month contract" are no perks: a perk has a limit too.
const PERK_LIMIT = words('up to|(?:a|per|each|every) year|annually|yearly|option|program(?:me)?|policy');
const ANYWHERE_PERK = new RegExp(`${PERK_TIME}[^,|]{0,40}work(?:ing)? from any|work(?:ing)? from any[^,|]{0,40}${PERK_TIME}`, 'u');

/** Whether a posting's text opens the job to Turkey, Europe, EMEA or anywhere, whatever single country its source lists it under. */
export function opensWider(text: string): boolean {
  return norm(text)
    .split(/\n|[.!?;]\s/)
    .some((s) => (OPEN_WIDER.test(s) || OPEN_REGION.test(s)) && !(ANYWHERE_PERK.test(s) && PERK_LIMIT.test(s)));
}

/** Added to the location of a remote posting whose text opens it wider than its source lists it: `keepLocation` then keeps it. */
export const OPEN_NOTE = "is-bul's reading: open to Europe or anywhere";

/** The location to store for a remote posting listed out of reach: with `OPEN_NOTE` when its text opens it wider, else as it is. */
export function widenLocation(location: string, remote: boolean | null, text: string): string {
  if (!remote || keepLocation(location, remote) || !opensWider(text)) return location;
  return [location, OPEN_NOTE].filter(Boolean).join('; ');
}

/** Whether the location names a country on `blockedCountries`, or one of its aliases, as whole words, or freehire reads the posting as open in such countries only. */
export function inBlockedCountry(location: string, countries: BlockedCountry[] = []): boolean {
  const terms = countries.flatMap((c) => [c.name, ...(c.aliases ?? [])]).map((t) => escapeRe(norm(t)));
  if (!terms.length) return false;
  const blocked = words(terms.join('|'));
  const only = norm(location).match(OPEN_ELSEWHERE)?.[1]?.split(', ');
  return blocked.test(norm(location)) || !!only?.every((code) => blocked.test(norm(COUNTRY_NAME.of(code.toUpperCase()) ?? '')));
}

/** The config lists and switches `dropReason` checks. */
export type Blocklists = Pick<Config, 'blockedCompanies' | 'blockedCountries' | 'onsiteCities' | 'skipForeignPermits' | 'skipAiInterviews'>;

/**
 * Why a posting is left out regardless of lane and reach, or null: too old (not on the company's own board), a blocked company, an AI interview (unless
 * allowed), a location in a blocked country, a work permit or residence abroad it requires or countries abroad it is limited to (when the owner skips those), on-site or hybrid in a Turkish city the owner does not accept.
 */
export function dropReason(
  job: Pick<RawJob, 'company' | 'url' | 'description' | 'postedAt' | 'location'> & Partial<Pick<RawJob, 'source' | 'remote'>>,
  lists: Blocklists = {},
  now = Date.now(),
): 'stale' | 'blocked' | 'ai-interview' | 'blocked-country' | 'permit' | 'location' | 'onsite' | null {
  if (!OWN_BOARDS.includes(job.source ?? '') && isStale(job.postedAt, now)) return 'stale';
  if (isBlocked(job, lists.blockedCompanies?.map((b) => b.name))) return 'blocked';
  if (lists.skipAiInterviews !== false && hasAiInterview(job.description)) return 'ai-interview';
  if (inBlockedCountry(job.location, lists.blockedCountries)) return 'blocked-country';
  if (lists.skipForeignPermits && needsForeignPermit(job.description)) return 'permit';
  if (lists.skipForeignPermits && limitedAbroad(job.description)) return 'location';
  if (onsiteElsewhere(job, lists.onsiteCities)) return 'onsite';
  return null;
}

type FilterConfig = LaneRules & Blocklists & Pick<Config, 'homeCity' | 'keywords' | 'languages'>;

/** Why the pre-filter leaves a posting out: a `dropReason`, a place out of reach, no lane for the title, or another language. */
export type SkipReason = NonNullable<ReturnType<typeof dropReason>> | 'title' | 'language';

/**
 * Cheap filter before any model sees a posting: not too old, no blocked company, AI interview or blocked country,
 * a reachable location and a lane. Easy-lane work that names a language the candidate does not speak is out of reach.
 * Gives the lane and relevance of a kept posting, or why it is left out.
 */
export function screen(job: RawJob, config: FilterConfig, now = Date.now()): { lane: Lane; relevance: number } | { skip: SkipReason } {
  const drop = dropReason(job, config, now);
  if (drop) return { skip: drop };
  if (!keepLocation(job.location, job.remote, ownCities(config))) return { skip: 'location' };
  const lane = laneHint(job.title, config, job.source === 'hn' ? job.description.slice(0, 600) : '');
  if (!lane) return { skip: 'title' };
  if (lane === 'easy' && needsOtherLanguage(job.title, config.languages)) return { skip: 'language' };
  return { lane, relevance: relevance(job.title, job.description, config.keywords) };
}
