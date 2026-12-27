export interface ListRow {
  id: string;
  source: string;
  company: string;
  title: string;
  /** The posting on its employer's own board when that is known, else the source's page. */
  url: string;
  /** 1 when `url` leads to the application; 0 when the owner has to find it behind the source's sign-in or redirect. */
  direct: number;
  /** Required form questions beyond the usual fields, or null when unknown. */
  apply_questions: number | null;
  status: string;
  lane: string;
  score: number;
  remote: string;
  verdict: string;
  summary: string;
  /** First published, or first seen here when the source gives no date. */
  posted: string;
  /** Days since `posted`. */
  age_days: number;
  last_seen: string;
  /** The owner's applications to other postings of this company, with the day of the last one when it was recorded. */
  applied_before?: { times: number; last: string | null };
}

/**
 * Of 6,600 hires, half had applied within a week of publishing and three quarters within three (StartWire, reported by ERE in 2017):
 * the table marks postings past two weeks (three until 2026-12-27: over half the owner's applications went to postings that old), and the new ones.
 */
export const OLD_DAYS = 14;
export const NEW_DAYS = 3;

/** SQL for triage order: a new posting counts like two keywords in the title, one of its first week like one (`relevance` gives 3 each). */
export const FRESH_POINTS = `CASE WHEN julianday('now') - julianday(coalesce(j.posted_at, j.first_seen)) <= ${NEW_DAYS} THEN 6
  WHEN julianday('now') - julianday(coalesce(j.posted_at, j.first_seen)) <= 7 THEN 3 ELSE 0 END`;

/** SQL, the whole days since a row of `jobs j` was published, as `list` shows and compares them. */
export const AGE_DAYS = `max(0, CAST(julianday('now') - julianday(coalesce(j.posted_at, j.first_seen)) AS INTEGER))`;

/**
 * `list`'s SQL order. `newest` (the default): newest posting first, the higher score first among equal ages. `score`: the
 * highest score first, then the freshest, then remote before on-site. Ages are compared in the whole days the table shows: by the second, hardly two are equal.
 */
export const ORDER = {
  newest: 'age_days, e.score DESC, posted DESC',
  score: `e.score DESC, age_days,
    CASE e.remote WHEN 'eligible' THEN 0 WHEN 'unclear' THEN 1 WHEN 'onsite_tr' THEN 2 ELSE 3 END, posted DESC`,
} as const;

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/** The summary, at most 300 characters: what speaks against a posting (pay, on-site days, a cut text) mostly stands after its first sentence. */
export function shortSummary(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > 300 ? `${flat.slice(0, 297).trimEnd()}...` : flat;
}

/** What applying takes: a kariyer.net application goes by email, and a posting without a direct link needs the owner's. */
export function formLabel(r: Pick<ListRow, 'source' | 'direct' | 'apply_questions'>): string {
  if (r.source === 'kariyer') return 'email';
  if (!r.direct) return 'your link';
  return r.apply_questions === null ? 'direct' : `${r.apply_questions} question${r.apply_questions === 1 ? '' : 's'}`;
}

/** A numbered Markdown table, ready to show the owner as it is; each posting's name is its link. */
export function listTable(rows: ListRow[]): string {
  const lines = ['| # | Score | Verdict | Posting | Form | Remote | Age | Summary | Id |', '|---|---|---|---|---|---|---|---|---|'];
  rows.forEach((r, i) => {
    const age = `${r.age_days}d${r.age_days > OLD_DAYS ? ' (old)' : r.age_days <= NEW_DAYS ? ' (new)' : ''}`;
    const name = cell(`${r.company} - ${r.title}`).replace(/[[\]]/g, '\\$&');
    const url = r.url.replace(/[()|\s]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    const before = r.applied_before ? ` (applied here ${r.applied_before.times}x${r.applied_before.last ? `, last ${r.applied_before.last}` : ''})` : '';
    lines.push(`| ${i + 1} | ${r.score} | ${r.verdict} | [${name}](${url})${before} | ${formLabel(r)} | ${r.remote} | ${age} | ${cell(shortSummary(r.summary))} | ${r.id} |`);
  });
  return lines.join('\n');
}
