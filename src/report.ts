import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { LANES, VERDICTS } from './evals.ts';
import { KIND_STATUS } from './outcome.ts';

/** Workflow order of `jobs.status`; the funnel, `status` and the CLI help follow it. */
export const STATUSES = ['new', 'evaluated', 'saved', 'applied', 'interview', 'offer', 'rejected', 'skipped', 'closed'];

export interface Count {
  name: string;
  n: number;
}

export interface LaneRow {
  lane: string;
  postings: number;
  apply: number;
  maybe: number;
  skip: number;
}

export interface WeekRow {
  /** The Monday of the week, YYYY-MM-DD (UTC). */
  week: string;
  n: number;
  avgScore: number;
}

/** One application sent, as the reply table counts it. */
export interface Sent {
  source: string;
  lane: string;
  score: number | null;
  /** The evaluation's `remote`: whether the posting hires someone in Turkey. */
  remote: string;
  /** Days between publishing and applying; null when either date is unknown. */
  age: number | null;
  cv: CvKind;
  /** Kinds of the recorded events, and the one its status stands for: `status <id> rejected` records no event. */
  events: string[];
}

export interface ReplyRow {
  name: string;
  sent: number;
  positive: number;
  rejected: number;
}

export interface Replies {
  sent: number;
  /** Applications with an answer of any kind: under MIN_ANSWERS the rows say nothing yet. */
  answered: number;
  groups: { name: string; rows: ReplyRow[] }[];
}

export interface ReportData {
  total: number;
  byStatus: Count[];
  bySource: Count[];
  byLane: LaneRow[];
  /** Ten buckets: 0-9, 10-19 ... 90-100. */
  histogram: number[];
  byWeek: WeekRow[];
  replies: Replies;
}

/** Escapes text from the database for HTML text and attribute values. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** The Monday (UTC) of the week an ISO date or timestamp falls in, as YYYY-MM-DD; null when it is not a date. */
export function weekStart(iso: string): string | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday)).toISOString().slice(0, 10);
}

/** Counts in funnel order: the known statuses first in workflow order, any other status after them, by name. */
export function orderStatuses(counts: Count[]): Count[] {
  const rank = (s: string) => (STATUSES.includes(s) ? STATUSES.indexOf(s) : STATUSES.length);
  return [...counts].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

/** Bucket 0-9 .. 80-89; 90 and above, 100 included, in the last. */
export function histogram(scores: number[]): number[] {
  const buckets = new Array<number>(10).fill(0);
  for (const s of scores) buckets[Math.max(0, Math.min(9, Math.floor(s / 10)))]++;
  return buckets;
}

/** Evaluations per week with their average score, by the date of the last scoring, oldest week first; rows with no usable date are left out. */
export function byWeek(rows: { evaluatedAt: string; score: number }[]): WeekRow[] {
  const weeks = new Map<string, { n: number; sum: number }>();
  for (const r of rows) {
    const w = weekStart(r.evaluatedAt);
    if (!w) continue;
    const acc = weeks.get(w) ?? { n: 0, sum: 0 };
    acc.n++;
    acc.sum += r.score;
    weeks.set(w, acc);
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, { n, sum }]) => ({ week, n, avgScore: Math.round((sum / n) * 10) / 10 }));
}

export type CvKind = 'general' | 'tailored' | 'unknown';

/**
 * Which CV an application's folder went out with. `cv.md` alone does not say: `use-general` copies the general CV there, and that
 * one is rewritten later. cv-tailor writes `notes.md` with every tailored CV and never beside a general one. `generals` are the
 * texts of the general CVs of today.
 */
export function cvKind(folder: string, generals: string[] = []): CvKind {
  if (!existsSync(join(folder, 'cv.md'))) return 'unknown';
  if (generals.includes(readFileSync(join(folder, 'cv.md'), 'utf8'))) return 'general';
  return existsSync(join(folder, 'notes.md')) ? 'tailored' : 'general';
}

/** Answers needed before a difference between two rows of the reply table means anything. */
export const MIN_ANSWERS = 10;
const POSITIVE = ['reply', 'interview', 'offer'];

const ageBand = (days: number | null): string => (days === null ? 'unknown' : days <= 3 ? '0-3 days' : days <= 14 ? '4-14 days' : '15 days or more');
const scoreBand = (score: number | null): string => (score === null ? 'unknown' : score >= 80 ? '80 or more' : score >= 70 ? '70-79' : 'under 70');

/** What came of the applications, by the things the owner can choose; an application counts once, a positive answer before a rejection. */
export function replies(sent: Sent[]): Replies {
  const outcome = (s: Sent) => (s.events.some((k) => POSITIVE.includes(k)) ? 'positive' : s.events.includes('rejection') ? 'rejected' : null);
  const group = (name: string, key: (s: Sent) => string) => {
    const rows = new Map<string, ReplyRow>();
    for (const s of sent) {
      const row = rows.get(key(s)) ?? { name: key(s), sent: 0, positive: 0, rejected: 0 };
      row.sent++;
      const o = outcome(s);
      if (o) row[o]++;
      rows.set(row.name, row);
    }
    return { name, rows: [...rows.values()].sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name)) };
  };
  return {
    sent: sent.length,
    answered: sent.filter(outcome).length,
    groups: [
      group('Posting age when sent', (s) => ageBand(s.age)),
      group('Source', (s) => s.source),
      group('CV', (s) => s.cv),
      group('Hires in Turkey', (s) => s.remote),
      group('Score', (s) => scoreBand(s.score)),
      group('Lane', (s) => s.lane),
      group('Message to a person there', (s) => (s.events.includes('outreach_sent') ? 'sent' : 'none recorded')),
    ],
  };
}

/** The applications of the database; `cvOf` says which CV a posting went out with. */
function sentApplications(db: DatabaseSync, cvOf: (id: string) => CvKind): Sent[] {
  const rows = db
    .prepare(`SELECT j.id, j.source, j.status, COALESCE(e.lane, j.lane_hint) AS lane, e.score, COALESCE(e.remote, 'unknown') AS remote,
        CAST(julianday(j.applied_at) - julianday(j.posted_at) AS INTEGER) AS age,
        (SELECT group_concat(v.kind) FROM events v WHERE v.job_id = j.id) AS events
      FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id WHERE j.status IN ('applied', 'interview', 'offer', 'rejected')`)
    .all() as unknown as (Omit<Sent, 'cv' | 'events'> & { id: string; status: string; events: string | null })[];
  const kindOf = (status: string) => Object.keys(KIND_STATUS).filter((kind) => KIND_STATUS[kind] === status);
  return rows.map(({ id, status, events, ...r }) => ({ ...r, cv: cvOf(id), events: [...(events?.split(',') ?? []), ...kindOf(status)] }));
}

/** The one line that says whether the reply table can be read yet. */
export const replyVerdict = (r: Replies): string =>
  `${r.answered} of ${r.sent} applications answered${r.answered < MIN_ANSWERS ? `: too few to compare the rows (about ${MIN_ANSWERS} answers needed)` : ''}`;

/** Reads the database, read-only (SELECTs only). */
export function reportData(db: DatabaseSync, cvOf: (id: string) => CvKind = () => 'unknown'): ReportData {
  const q = <T>(sql: string) => (db.prepare(sql).all() as unknown as T[]).map((r) => ({ ...r }));
  const byStatus = q<Count>('SELECT status AS name, COUNT(*) AS n FROM jobs GROUP BY status');
  const bySource = q<Count>('SELECT source AS name, COUNT(*) AS n FROM jobs GROUP BY source ORDER BY n DESC, source');
  const lanes = q<{ lane: string; verdict: string | null; n: number }>(
    `SELECT COALESCE(e.lane, j.lane_hint) AS lane, e.verdict AS verdict, COUNT(*) AS n
     FROM jobs j LEFT JOIN evaluations e ON e.job_id = j.id GROUP BY 1, 2`,
  );
  const evals = q<{ evaluatedAt: string; score: number }>('SELECT evaluated_at AS evaluatedAt, score FROM evaluations');
  const byLane = new Map<string, LaneRow>();
  for (const r of lanes) {
    const row = byLane.get(r.lane) ?? { lane: r.lane, postings: 0, apply: 0, maybe: 0, skip: 0 };
    row.postings += r.n;
    if (r.verdict && VERDICTS.includes(r.verdict)) row[r.verdict as 'apply' | 'maybe' | 'skip'] += r.n;
    byLane.set(r.lane, row);
  }
  const rank = (l: string) => (LANES.includes(l) ? LANES.indexOf(l) : LANES.length);
  return {
    total: byStatus.reduce((sum, r) => sum + r.n, 0),
    byStatus: orderStatuses(byStatus),
    bySource,
    byLane: [...byLane.values()].sort((a, b) => rank(a.lane) - rank(b.lane) || a.lane.localeCompare(b.lane)),
    histogram: histogram(evals.map((e) => e.score)),
    byWeek: byWeek(evals),
    replies: replies(sentApplications(db, cvOf)),
  };
}

const bars = (rows: Count[]): string => {
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return '<p class="muted">Nothing yet.</p>';
  return `<div class="bars">${rows
    .map(
      (r) => `<div class="row"><span class="label">${escapeHtml(r.name)}</span><span class="track"><span class="fill" style="width:${((r.n / max) * 100).toFixed(1)}%"></span></span><span class="num">${r.n}</span></div>`,
    )
    .join('')}</div>`;
};

function replyTable(r: Replies): string {
  if (!r.sent) return '<p class="muted">No applications yet.</p>';
  const rows = r.groups
    .map((g) => `<tr><th colspan="5">${escapeHtml(g.name)}</th></tr>${g.rows.map((x) => `<tr><td>${escapeHtml(x.name)}</td><td>${x.sent}</td><td>${x.positive}</td><td>${x.rejected}</td><td>${x.sent - x.positive - x.rejected}</td></tr>`).join('')}`)
    .join('');
  return `<p>${escapeHtml(replyVerdict(r))}.</p><table><thead><tr><th></th><th>Sent</th><th>Reply or interview</th><th>Rejection</th><th>No answer yet</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Bars for evaluations per week with a line for the average score (0-100), as inline SVG, and a table with the exact numbers. */
function weekChart(weeks: WeekRow[]): string {
  if (!weeks.length) return '<p class="muted">No evaluations yet.</p>';
  const W = 720;
  const H = 220;
  const pad = { l: 36, r: 36, t: 12, b: 28 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const slot = iw / weeks.length;
  const maxN = Math.max(1, ...weeks.map((w) => w.n));
  const x = (i: number) => pad.l + slot * (i + 0.5);
  const yN = (n: number) => pad.t + ih - (n / maxN) * ih;
  const yS = (s: number) => pad.t + ih - (s / 100) * ih;
  const rects = weeks
    .map((w, i) => `<rect x="${(x(i) - slot * 0.35).toFixed(1)}" y="${yN(w.n).toFixed(1)}" width="${(slot * 0.7).toFixed(1)}" height="${(pad.t + ih - yN(w.n)).toFixed(1)}" class="bar"><title>${escapeHtml(w.week)}: ${w.n} evaluations, average ${w.avgScore}</title></rect>`)
    .join('');
  const line = weeks.map((w, i) => `${x(i).toFixed(1)},${yS(w.avgScore).toFixed(1)}`).join(' ');
  const dots = weeks.map((w, i) => `<circle cx="${x(i).toFixed(1)}" cy="${yS(w.avgScore).toFixed(1)}" r="3" class="dot"/>`).join('');
  const labelEvery = Math.ceil(weeks.length / 12);
  const labels = weeks
    .map((w, i) => (i % labelEvery === 0 ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="tick">${escapeHtml(w.week.slice(5))}</text>` : ''))
    .join('');
  const axes = `<line x1="${pad.l}" y1="${pad.t + ih}" x2="${W - pad.r}" y2="${pad.t + ih}" class="axis"/>
    <text x="${pad.l - 6}" y="${pad.t + 8}" text-anchor="end" class="tick">${maxN}</text><text x="${pad.l - 6}" y="${pad.t + ih}" text-anchor="end" class="tick">0</text>
    <text x="${W - pad.r + 6}" y="${pad.t + 8}" class="tick">100</text><text x="${W - pad.r + 6}" y="${pad.t + ih}" class="tick">0</text>`;
  const table = weeks.map((w) => `<tr><td>${escapeHtml(w.week)}</td><td>${w.n}</td><td>${w.avgScore}</td></tr>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Postings by the week they were last scored, and their average score">${axes}${rects}<polyline points="${line}" class="line"/>${dots}${labels}</svg>
    <p class="legend"><span class="key bar"></span>postings by the week they were last scored (left axis) <span class="key line"></span>average score (right axis, 0-100). Weeks start on Monday.</p>
    <table><thead><tr><th>Week of</th><th>Evaluations</th><th>Average score</th></tr></thead><tbody>${table}</tbody></table>`;
}

const CSS = `:root{--bg:#fff;--fg:#1c2128;--muted:#6b7280;--line:#d8dee4;--accent:#2563eb;--accent2:#d97706}
@media(prefers-color-scheme:dark){:root{--bg:#14171c;--fg:#e6e9ee;--muted:#9aa3af;--line:#2d333b;--accent:#6ea0ff;--accent2:#f0a54a}}
body{font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg);max-width:820px;margin:2rem auto;padding:0 1rem}
h1{font-size:1.6rem;margin-bottom:.2rem}h2{font-size:1.1rem;margin:2rem 0 .6rem;border-bottom:1px solid var(--line);padding-bottom:.3rem}
.muted{color:var(--muted)}.row{display:flex;align-items:center;gap:.6rem;margin:.2rem 0}.label{width:9rem;flex:none;overflow:hidden;text-overflow:ellipsis}
.track{flex:1;background:var(--line);height:.9rem;border-radius:3px;overflow:hidden}.fill{display:block;height:100%;background:var(--accent)}.num{width:3rem;text-align:right;font-variant-numeric:tabular-nums}
table{border-collapse:collapse;margin:.6rem 0}th,td{padding:.25rem .8rem;text-align:right;border-bottom:1px solid var(--line)}th:first-child,td:first-child{text-align:left}
svg{width:100%;height:auto}.bar{fill:var(--accent)}.line{fill:none;stroke:var(--accent2);stroke-width:2}.dot{fill:var(--accent2)}.axis{stroke:var(--line)}.tick{fill:var(--muted);font-size:10px}
.legend{color:var(--muted);font-size:.85rem}.key{display:inline-block;width:.8rem;height:.8rem;margin:0 .3rem 0 .6rem;vertical-align:middle}.key.line{background:var(--accent2);height:3px}`;

/** The whole dashboard as one self-contained HTML string; everything from the database is escaped. */
export function renderDashboard(d: ReportData, generated: string): string {
  const histRows = d.histogram.map((n, i) => ({ name: i === 9 ? '90-100' : `${i * 10}-${i * 10 + 9}`, n }));
  const laneRows = d.byLane
    .map((l) => `<tr><td>${escapeHtml(l.lane)}</td><td>${l.postings}</td><td>${l.apply}</td><td>${l.maybe}</td><td>${l.skip}</td></tr>`)
    .join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>is-bul dashboard</title><style>${CSS}</style></head><body>
<h1>is-bul dashboard</h1>
<p class="muted">Generated ${escapeHtml(generated)} from ${d.total} postings.</p>
<h2>Funnel by status</h2>${bars(d.byStatus)}
<h2>What came of the applications</h2>${replyTable(d.replies)}
<h2>By source</h2>${bars(d.bySource)}
<h2>By lane</h2>${
    d.byLane.length
      ? `<table><thead><tr><th>Lane</th><th>Postings</th><th>Apply</th><th>Maybe</th><th>Skip</th></tr></thead><tbody>${laneRows}</tbody></table><p class="muted">Lane is the evaluation's, or the title-based hint for postings not evaluated yet; verdict counts cover evaluated postings.</p>`
      : '<p class="muted">Nothing yet.</p>'
  }
<h2>Score histogram</h2>${bars(histRows)}
<h2>Scores over time</h2>${weekChart(d.byWeek)}
</body></html>
`;
}
