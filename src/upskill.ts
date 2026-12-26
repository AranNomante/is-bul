import type { DatabaseSync } from 'node:sqlite';

/**
 * Default floor for a good fit: score 45, where docs/evaluation.md's "a stretch worth a look" band and the `maybe` verdict
 * start. A higher floor would hide the gaps worth learning: one missing critical requirement caps a score at 60.
 */
export const GOOD_FIT_SCORE = 45;

export interface EvalRow {
  score: number;
  /** The stored `evaluations.requirements` JSON. */
  requirements: string;
}

export interface Gap {
  /** The requirement text, normalized by `normalizeReq`. */
  req: string;
  /** Good-fit postings (score at or above the floor) where it is missing (or partial, as asked). */
  good: number;
  /** Of those, the ones where the posting requires it (`critical`). */
  critical: number;
  /** All evaluated postings where it is missing. */
  total: number;
}

/** Lowercase, trimmed, whitespace collapsed. */
export function normalizeReq(req: string): string {
  return req.toLowerCase().trim().replace(/\s+/g, ' ');
}

/**
 * Requirements with status `missing` (or `partial`), counted once per posting: most good-fit postings first, then most critical among
 * them, then most postings overall, then by text.
 */
export function rankGaps(rows: EvalRow[], minScore = GOOD_FIT_SCORE, status: 'missing' | 'partial' = 'missing'): Gap[] {
  const gaps = new Map<string, Gap>();
  for (const row of rows) {
    const good = row.score >= minScore;
    const seen = new Map<string, boolean>();
    for (const r of JSON.parse(row.requirements) as { req?: unknown; status?: unknown; critical?: unknown }[]) {
      if (r?.status !== status || typeof r.req !== 'string') continue;
      const req = normalizeReq(r.req);
      if (req) seen.set(req, (seen.get(req) ?? false) || r.critical === true);
    }
    for (const [req, critical] of seen) {
      const gap = gaps.get(req) ?? { req, good: 0, critical: 0, total: 0 };
      gap.total++;
      if (good) {
        gap.good++;
        if (critical) gap.critical++;
      }
      gaps.set(req, gap);
    }
  }
  return [...gaps.values()].sort((a, b) => b.good - a.good || b.critical - a.critical || b.total - a.total || a.req.localeCompare(b.req));
}

/** Reads the evaluations, read-only (one SELECT). */
export function evalRows(db: DatabaseSync): EvalRow[] {
  return (db.prepare('SELECT score, requirements FROM evaluations').all() as unknown as EvalRow[]).map((r) => ({ ...r }));
}
