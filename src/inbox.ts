import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { slug } from './text.ts';

/** Statuses `applied` lists: applications still waiting for news. Offers and rejections are settled. */
export const AWAITING = ['applied', 'interview'];

/** What the inbox skill needs to search the owner's mail for one application. */
export interface Applied {
  id: string;
  source: string;
  company: string;
  title: string;
  status: string;
  /** YYYY-MM-DD. */
  applied: string;
  /** Marked applied before `jobs.applied_at` existed: `applied` is its last evaluation, else first seen. */
  estimated: boolean;
  /** Gmail's `after:` date, YYYY/MM/DD: the day before `applied`, since Gmail reads dates in its own time zone. */
  after: string;
  /** The host of the posting's page: the employer's own when it is known. */
  host: string;
  /** The company's token in the posting URL (Greenhouse, Lever, Ashby board; Himalayas company), or null. */
  token: string | null;
  /** The company's own domains: from the addresses in `email.md`, and URLs or addresses in the posting whose name matches the company. */
  domains: string[];
  /** The To addresses of `out/<id>/email.md`, when the application went by email. */
  emailTo: string[];
  /** Events already recorded, so the same news is not suggested twice. */
  events: { kind: string; date: string }[];
}

// Free mail providers: an application address there names a person's mailbox, not the company's domain.
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.tr', 'outlook.com', 'outlook.com.tr', 'live.com', 'msn.com',
  'yahoo.com', 'yandex.com', 'yandex.com.tr', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'mail.ru',
]);
// Second-level labels under a country code: acme.com.tr is one domain, not com.tr.
const SECOND_LEVEL = new Set(['com', 'co', 'org', 'net', 'gov', 'edu', 'ac', 'gen', 'biz', 'info', 'bel', 'av', 'web', 'tv']);
const EMAIL = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g;
const LINK_HOST = /https?:\/\/([\w.-]+)/g;
// Posting URLs whose first path segment is the company's board token, and Himalayas' company pages.
const TOKEN_HOST = /^(?:(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io|jobs(?:\.eu)?\.lever\.co|jobs\.ashbyhq\.com)$/;

/** The registrable domain of a host, lowercased and without `www.`: careers.acme.com -> acme.com, www.acme.com.tr -> acme.com.tr. */
export function baseDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  const n = labels.length >= 3 && (labels.at(-1) as string).length === 2 && SECOND_LEVEL.has(labels.at(-2) as string) ? 3 : 2;
  return labels.slice(-n).join('.');
}

/** Whether a domain's name label and the company name, both without spaces and punctuation, start the same way (4+ characters). */
export function namesCompany(domain: string, company: string): boolean {
  const label = slug(domain.split('.')[0] as string).replaceAll('-', '');
  const name = slug(company).replaceAll('-', '');
  const [short, long] = label.length <= name.length ? [label, name] : [name, label];
  return short.length >= 4 && long.startsWith(short);
}

/** The addresses on the `To:` line of an `email.md`, lowercased; [] when it has none. */
export function emailTo(text: string): string[] {
  const line = text.match(/^To:[ \t]*(.+)$/m)?.[1] ?? '';
  return [...line.matchAll(EMAIL)].map((m) => m[0].toLowerCase());
}

/** The match hints for one posting: URL host and token, the company's own domains, and the email application's addresses. */
export function matchHints(
  job: { source: string; company: string; url: string; description: string },
  emailMd = '',
): Pick<Applied, 'host' | 'token' | 'domains' | 'emailTo'> {
  let host = '';
  let token: string | null = null;
  try {
    const u = new URL(job.url);
    host = u.hostname.toLowerCase();
    const segments = u.pathname.split('/').filter(Boolean);
    if (TOKEN_HOST.test(host)) token = segments[0] ?? null;
    else if (host === 'himalayas.app' && segments[0] === 'companies') token = segments[1] ?? null;
  } catch {
    // An unparsable URL gives no host hint.
  }
  const to = emailTo(emailMd);
  const domains = new Set(to.map((a) => baseDomain(a.split('@')[1] as string)).filter((d) => !FREE_MAIL.has(d)));
  const found = [host, ...[...job.description.matchAll(LINK_HOST)].map((m) => m[1] as string), ...[...job.description.matchAll(EMAIL)].map((m) => m[1] as string)];
  for (const h of found) {
    if (!h.includes('.')) continue;
    const d = baseDomain(h);
    if (!FREE_MAIL.has(d) && namesCompany(d, job.company)) domains.add(d);
  }
  return { host, token, domains: [...domains], emailTo: to };
}

/**
 * Postings waiting for news (status applied or interview), oldest application first, with what the inbox skill searches
 * mail by. Read-only: `outDir(id)` is the posting's out folder, read for `email.md` only.
 */
export function appliedPostings(db: DatabaseSync, outDir: (id: string) => string): Applied[] {
  const rows = db
    .prepare(`SELECT j.id, j.source, j.company, j.title, j.status, coalesce(nullif(j.apply_url, ''), j.url) AS url, j.description, j.applied_at IS NULL AS estimated,
        date(COALESCE(j.applied_at, e.evaluated_at, j.first_seen), 'localtime') AS applied
      FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
      WHERE j.status IN (${AWAITING.map(() => '?').join(', ')})
      ORDER BY applied, j.id`)
    .all(...AWAITING) as unknown as { id: string; source: string; company: string; title: string; status: string; url: string; description: string; estimated: number; applied: string }[];
  const events = db.prepare('SELECT kind, date FROM events WHERE job_id = ? ORDER BY date, id');
  return rows.map((r) => {
    const file = join(outDir(r.id), 'email.md');
    const emailMd = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const after = new Date(Date.parse(r.applied) - 86_400_000).toISOString().slice(0, 10).replaceAll('-', '/');
    return {
      id: r.id,
      source: r.source,
      company: r.company,
      title: r.title,
      status: r.status,
      applied: r.applied,
      estimated: r.estimated === 1,
      after,
      ...matchHints(r, emailMd),
      events: events.all(r.id) as unknown as { kind: string; date: string }[],
    };
  });
}
