export interface ListRow {
  id: string;
  company: string;
  title: string;
  url: string;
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
}

/** Most hiring happens in a posting's first weeks: older postings are marked in the table. */
export const OLD_DAYS = 30;

/**
 * `list`'s SQL order. `newest` (the default): newest posting first, the higher score first among equal ages. `score`: the
 * highest score first, then the freshest, then remote before on-site.
 */
export const ORDER = {
  newest: 'posted DESC, e.score DESC',
  score: `e.score DESC, posted DESC,
    CASE e.remote WHEN 'eligible' THEN 0 WHEN 'unclear' THEN 1 WHEN 'onsite_tr' THEN 2 ELSE 3 END`,
} as const;

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/** The summary's first sentence, at most 160 characters: the table is shown whole, and the rest is in the evaluation. */
export function shortSummary(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  const first = flat.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? flat;
  return first.length > 160 ? `${first.slice(0, 157).trimEnd()}...` : first;
}

/** A numbered Markdown table, ready to show the owner as it is. */
export function listTable(rows: ListRow[]): string {
  const lines = ['| # | Score | Verdict | Posting | Remote | Age | Summary | Id |', '|---|---|---|---|---|---|---|---|'];
  rows.forEach((r, i) => {
    const age = `${r.age_days}d${r.age_days > OLD_DAYS ? ' (old)' : ''}`;
    lines.push(`| ${i + 1} | ${r.score} | ${r.verdict} | ${cell(`${r.company} - ${r.title}`)} | ${r.remote} | ${age} | ${cell(shortSummary(r.summary))} | ${r.id} |`);
  });
  return lines.join('\n');
}
