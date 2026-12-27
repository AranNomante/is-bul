export type Lane = 'core' | 'diploma' | 'easy';
export type SourceName = 'greenhouse' | 'lever' | 'ashby' | 'remotive' | 'remoteok' | 'himalayas' | 'hn' | 'kariyer' | 'freehire' | 'linkedin' | 'websearch';

/** A posting as a source adapter returns it, before filtering and storage. */
export interface RawJob {
  source: SourceName;
  externalId: string;
  company: string;
  title: string;
  /** Free text, as the source gives it. */
  location: string;
  /** The source's own remote flag, when it has one. */
  remote: boolean | null;
  url: string;
  /** The posting on its employer's own board, when `url` is another site's page for it. */
  applyUrl?: string | null;
  /** How many questions the application form requires beyond name, contact details and CV, when the source counts them. */
  applyQuestions?: number | null;
  /** Plain text. */
  description: string;
  salary: string | null;
  /** ISO 8601. */
  postedAt: string | null;
}

export interface Company {
  name: string;
  ats: 'greenhouse' | 'lever' | 'ashby';
  token: string;
  /** Lever boards hosted in the EU. */
  region?: 'eu';
}

/** `config.json`: personal and gitignored; `config.example.json` shows the shape. */
export interface Config {
  /** The candidate's city; kariyer.net details for postings there are fetched first. */
  homeCity: string;
  /** Languages the candidate works in, as English names in lowercase, e.g. "turkish". */
  languages: string[];
  /** Job-title terms per lane (regex alternatives, matched as whole words in lowercase); the first lane that matches wins. */
  lanes: Record<Lane, string[]>;
  /** Title terms that drop a posting before any lane: seniority or fields the candidate does not want. */
  excludeTitles: string[];
  /** Himalayas search queries for remote work open to Turkey, mostly easy-lane. */
  himalayasQueries: string[];
  /** Profile keywords; postings that mention them are triaged first. */
  keywords: string[];
  /** kariyer.net search paths, one page each; robots.txt allows `/is-ilanlari` with `?kw=`. */
  kariyerSearches: string[];
  /** freehire.me search queries (`q`, up to 5 alternatives joined by OR), at most 20; each runs once per scope in src/sources/freehire.ts. */
  freehireSearches?: string[];
  /** LinkedIn guest job searches, at most 12. Optional: without them LinkedIn is not fetched. */
  linkedinSearches?: LinkedinSearch[];
  companies: Company[];
  /**
   * Companies whose postings are never stored: AI-interview talent pools, gig platforms, slow talent marketplaces.
   * `name` is matched as whole words against the company, and against the URL host; `reason` is shown to the owner at setup.
   */
  blockedCompanies?: BlockedCompany[];
  /**
   * Countries whose postings are never stored, usually because their pay bands sit well below the owner's level.
   * `name` and each of `aliases` (big cities, regions such as "latam") are matched as whole words against the location.
   */
  blockedCountries?: BlockedCountry[];
  /**
   * Turkish cities where the owner takes on-site or hybrid work, lowercase ("izmir"). A posting the source marks on-site or
   * hybrid (or whose location says so) in another Turkish city is never stored. Left out: none is dropped for being on-site,
   * but a city that is neither `homeCity` nor one of `TR_CITIES` (src/filter.ts) is out of reach unless named here;
   * an empty list: none that names a Turkish city. On-site work abroad is not affected. `/profile` sets it from `tercihler.md`.
   */
  onsiteCities?: string[];
  /**
   * Drop postings and skip forms that demand a work permit, residence or citizenship in a country other than Turkey,
   * and postings whose "available from" line names only other countries. Off unless true: an owner
   * who holds a permit, or would move with a sponsored visa, can apply to them. `/profile` sets it.
   */
  skipForeignPermits?: boolean;
  /** Drop postings that screen applicants with an AI interview. On unless false. */
  skipAiInterviews?: boolean;
  /** How `/apply`, `/tailor` and `/fill` treat application forms. */
  application?: ApplicationRules;
  /** Optional: the AI platform that `agent` and `triage` call (src/ai.ts). Without it they need --ai. */
  ai?: AiSettings;
  /** Optional: fills the placeholders in tailored CVs and cover letters when `pdf` makes the PDFs. Never sent to an agent. */
  contact?: Contact;
}

/** One LinkedIn guest search: `location` as LinkedIn names places ("Turkey", "European Union"); `remote` adds the remote filter. */
export interface LinkedinSearch {
  keywords: string;
  location: string;
  remote?: boolean;
}

export interface BlockedCompany {
  name: string;
  reason: string;
}

export interface BlockedCountry {
  name: string;
  aliases?: string[];
  reason: string;
}

export interface ApplicationRules {
  /** Skip a posting whose application form asks for a video, even as an option. */
  skipVideoForms?: boolean;
  /** The order `list` uses without --sort: `newest` (the default) or `score` (best score, then freshest, then remote first). */
  listSort?: 'newest' | 'score';
}

/** The models the files in `.claude/agents/` name. */
export type ClaudeModel = 'haiku' | 'sonnet' | 'opus';

export interface AiSettings {
  /** A platform src/ai.ts knows, or any name for the server at `baseUrl`. */
  provider: string;
  /** An OpenAI-compatible API, up to and without `/chat/completions`. */
  baseUrl?: string;
  /** The environment variable that holds the API key. The key itself never goes into this file. */
  keyEnv?: string;
  /** The model that stands in for each Claude model. */
  models?: Partial<Record<ClaudeModel, string>>;
}

/** An empty string means the owner has none: `pdf` leaves it out without asking for it. */
export interface Contact {
  /** Names the PDFs (`Ada-Lovelace-CV.pdf`); the documents take the name from the profile. */
  name?: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  github?: string;
  /** A personal site or portfolio. */
  website?: string;
}
