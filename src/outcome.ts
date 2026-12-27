import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fillContact } from './pdf.ts';
import { transaction } from './transaction.ts';
import type { Contact } from './types.ts';

/** What `outcome` records about an application. `jobs.status` stays the summary; an event does not replace it. */
export const EVENT_KINDS = ['reply', 'rejection', 'interview', 'offer', 'followup_sent', 'outreach_sent', 'other'];
/** The status an event of this kind sets, only when the owner passes --set-status. */
export const KIND_STATUS: Record<string, string> = { rejection: 'rejected', offer: 'offer', interview: 'interview' };
/** Days after applying, with no event recorded, before `outcome --silent` lists a posting. */
export const SILENT_DAYS = 14;

const DAY = 86_400_000;

/** Today where the owner is, YYYY-MM-DD: in UTC it is still yesterday for the first hours of a Turkish day. */
export const localDate = (d = new Date()): string => d.toLocaleDateString('sv-SE');

/** A real calendar date written YYYY-MM-DD (Date.parse alone takes 2026-02-30 as March 2). */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** Why an event cannot be recorded, or null. */
export function eventProblem(kind: string, date: string, setStatus = false): string | null {
  if (!EVENT_KINDS.includes(kind)) return `Kind must be one of ${EVENT_KINDS.join('|')}`;
  if (!isIsoDate(date)) return `Date must be a real date written YYYY-MM-DD, got "${date}"`;
  // An interview may be recorded under the day it will take place.
  if (kind !== 'interview' && date > localDate()) return `Date must not be in the future, got "${date}"`;
  if (setStatus && !KIND_STATUS[kind]) return `--set-status works only with ${Object.keys(KIND_STATUS).join(', ')}`;
  return null;
}

/** Records one event; the status changes only with `setStatus`, to the kind's matching status. Throws on a bad kind, date or id. */
export function addEvent(
  db: DatabaseSync,
  jobId: string,
  kind: string,
  date: string,
  notes: string,
  setStatus = false,
): { company: string; title: string; before: string; after: string } {
  const problem = eventProblem(kind, date, setStatus);
  if (problem) throw new Error(problem);
  const job = db.prepare('SELECT company, title, status FROM jobs WHERE id = ?').get(jobId) as { company: string; title: string; status: string } | undefined;
  if (!job) throw new Error(`No posting with id ${jobId}`);
  const after = setStatus ? (KIND_STATUS[kind] as string) : job.status;
  transaction(db, () => {
    db.prepare('INSERT INTO events (job_id, kind, date, notes, created_at) VALUES (?, ?, ?, ?, ?)').run(jobId, kind, date, notes, new Date().toISOString());
    if (after !== job.status) db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(after, jobId);
  });
  return { company: job.company, title: job.title, before: job.status, after };
}

export interface Silent {
  id: string;
  source: string;
  company: string;
  title: string;
  /** YYYY-MM-DD. */
  applied: string;
  /** Marked applied before `jobs.applied_at` existed: `applied` is its last evaluation (the check before applying), else first seen. */
  estimated: boolean;
  days: number;
}

/** Postings with status applied and no event recorded but a message to a person there, `days` or more days after applying (`today` is YYYY-MM-DD), longest first. */
export function silentApplications(db: DatabaseSync, days: number, today: string): Silent[] {
  const rows = db
    .prepare(`SELECT j.id, j.source, j.company, j.title, j.applied_at IS NULL AS estimated,
        date(COALESCE(j.applied_at, e.evaluated_at, j.first_seen), 'localtime') AS applied
      FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id
      WHERE j.status = 'applied' AND NOT EXISTS (SELECT 1 FROM events v WHERE v.job_id = j.id AND v.kind != 'outreach_sent')
      ORDER BY applied, j.id`)
    .all() as unknown as (Omit<Silent, 'estimated' | 'days'> & { estimated: number })[];
  return rows
    .map((r) => ({ ...r, estimated: r.estimated === 1, days: Math.floor((Date.parse(today) - Date.parse(r.applied)) / DAY) }))
    .filter((r) => r.days >= days);
}

/**
 * A follow-up email for the owner to edit and send: in Turkish for kariyer.net postings, English otherwise; to the address
 * and in the thread of an email application (`email.md`'s To and Subject), the contact details filled as `pdf` fills them.
 */
export function followupDraft(job: Pick<Silent, 'source' | 'company' | 'title' | 'applied'>, contact: Contact = {}, email: { to?: string; subject?: string } = {}): string {
  const turkish = job.source === 'kariyer';
  const on = new Date(`${job.applied}T00:00:00Z`).toLocaleDateString(turkish ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const subject = email.subject ? `Re: ${email.subject}` : turkish ? `Başvurum hakkında: ${job.title}` : `Following up on my application: ${job.title}`;
  const body = turkish
    ? [
        `Merhaba ${job.company} ekibi,`,
        '',
        `${on} tarihinde ${job.title} pozisyonuna başvurmuştum. Pozisyonla hâlâ çok ilgileniyorum; süreçteki sonraki adımlar ya da zamanlama hakkında bilgi alabilirsem sevinirim.`,
        '',
        'İhtiyaç duyduğunuz başka bir bilgi ya da belge olursa memnuniyetle iletirim.',
        '',
        'Saygılarımla,',
      ]
    : [
        `Hello ${job.company} team,`,
        '',
        `I applied for the ${job.title} role on ${on} and wanted to follow up. I am still very interested in the position and would be glad to hear about the next steps or your timeline.`,
        '',
        'If you need anything else from me, I am happy to send it.',
        '',
        'Best regards,',
      ];
  const text = [
    `To: ${email.to ?? "(the address your application's confirmation came from, or the recruiter's)"}`,
    `Subject: ${subject}`,
    '',
    ...body,
    contact.name || '[your name]',
    '[email] · [phone] · [LinkedIn]',
    '',
  ].join('\n');
  return fillContact(text, contact).text;
}

/**
 * Writes `followup.md` into a posting's out folder: only when the folder exists, and never over one already there (it may
 * hold the owner's edits).
 */
export function writeFollowup(job: Silent, folder: string, contact: Contact = {}): { file: string; result: 'written' | 'exists' | 'no-folder' } {
  const file = join(folder, 'followup.md');
  if (!existsSync(folder)) return { file, result: 'no-folder' };
  if (existsSync(file)) return { file, result: 'exists' };
  const sent = existsSync(join(folder, 'email.md')) ? readFileSync(join(folder, 'email.md'), 'utf8') : '';
  const email = { to: sent.match(/^To:[ \t]*(.+)$/m)?.[1]?.trim(), subject: sent.match(/^Subject:[ \t]*(.+)$/m)?.[1]?.trim() };
  writeFileSync(file, followupDraft(job, contact, email));
  return { file, result: 'written' };
}
