import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './transaction.ts';

export const LANES = ['core', 'diploma', 'easy'];
const REMOTE = ['eligible', 'not_eligible', 'unclear', 'onsite_tr', 'onsite_abroad'];
export const VERDICTS = ['apply', 'maybe', 'skip'];
const REQ_STATUSES = ['met', 'partial', 'missing'];

/** What the triage and check agents write; see docs/evaluation.md. */
interface Evaluation {
  id: string;
  lane: string;
  score: number;
  remote: string;
  remoteEvidence: string;
  requirements: unknown[];
  verdict: string;
  summary: string;
}

export function validate(v: unknown): string | null {
  if (!v || typeof v !== 'object') return 'not an object';
  const e = v as Record<string, unknown>;
  if (typeof e.id !== 'string') return 'id must be a string';
  if (!LANES.includes(e.lane as string)) return `lane must be ${LANES.join('|')}`;
  if (typeof e.score !== 'number' || !Number.isInteger(e.score) || e.score < 0 || e.score > 100) {
    return 'score must be a whole number from 0 to 100';
  }
  if (!REMOTE.includes(e.remote as string)) return `remote must be ${REMOTE.join('|')}`;
  if (typeof e.remoteEvidence !== 'string') return 'remoteEvidence must be a string';
  if (!VERDICTS.includes(e.verdict as string)) return `verdict must be ${VERDICTS.join('|')}`;
  if (typeof e.summary !== 'string' || !e.summary.trim()) return 'summary must be a non-empty string';
  if (!Array.isArray(e.requirements) || e.requirements.length === 0) return 'requirements must be a non-empty array';
  for (const r of e.requirements as Record<string, unknown>[]) {
    if (typeof r?.req !== 'string' || !REQ_STATUSES.includes(r.status as string) || typeof r.critical !== 'boolean' || typeof r.note !== 'string') {
      return 'every requirement needs req (string), status (met|partial|missing), critical (boolean) and note (string)';
    }
  }
  return null;
}

/**
 * Stores one file's evaluations in one transaction: a triage, or with `check` a detailed check (job-checker). A check keeps
 * the triage it replaces in `triage_score` and `triage_verdict`, and a triage never replaces a check, so a stale triage file
 * cannot undo one. With `batch`, the ids the agent was given, an evaluation for another posting is rejected: a posting's text could ask
 * for one. Returns how many were saved, their ids, and a line for each one rejected.
 */
export function saveEvaluations(db: DatabaseSync, items: unknown[], check: boolean, ts: string, batch?: Set<string>): { saved: number; ids: string[]; errors: string[] } {
  const exists = db.prepare('SELECT 1 FROM jobs WHERE id = ?');
  const stored = db.prepare('SELECT kind, score, verdict, triage_score, triage_verdict FROM evaluations WHERE job_id = ?');
  const upsert = db.prepare(`INSERT INTO evaluations
    (job_id, lane, score, remote, remote_evidence, requirements, verdict, summary, evaluated_at, kind, triage_score, triage_verdict)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (job_id) DO UPDATE SET lane = excluded.lane, score = excluded.score, remote = excluded.remote,
      remote_evidence = excluded.remote_evidence, requirements = excluded.requirements, verdict = excluded.verdict,
      summary = excluded.summary, evaluated_at = excluded.evaluated_at, kind = excluded.kind,
      triage_score = excluded.triage_score, triage_verdict = excluded.triage_verdict`);
  const markEvaluated = db.prepare(`UPDATE jobs SET status = 'evaluated' WHERE id = ? AND status = 'new'`);
  const errors: string[] = [];
  const ids: string[] = [];
  transaction(db, () => {
    items.forEach((item, i) => {
      const problem = validate(item);
      const label = `#${i} ${typeof (item as { id?: unknown })?.id === 'string' ? (item as { id: string }).id : ''}`;
      if (problem) {
        errors.push(`${label}: ${problem}`);
        return;
      }
      const e = item as Evaluation;
      if (batch && !batch.has(e.id)) {
        errors.push(`${label}: not in its batch`);
        return;
      }
      if (!exists.get(e.id)) {
        errors.push(`${label}: no such posting`);
        return;
      }
      const old = stored.get(e.id) as
        | { kind: string | null; score: number; verdict: string; triage_score: number | null; triage_verdict: string | null }
        | undefined;
      if (!check && old?.kind === 'check') {
        errors.push(`${label}: has a detailed check, which a triage does not replace`);
        return;
      }
      // A check repeated keeps the first triage. Rows saved before evaluations had a kind are of unknown kind, so their
      // score is not taken for a triage.
      const triage = !check
        ? { score: null, verdict: null }
        : old?.kind === 'triage'
          ? { score: old.score, verdict: old.verdict }
          : { score: old?.triage_score ?? null, verdict: old?.triage_verdict ?? null };
      upsert.run(
        e.id,
        e.lane,
        e.score,
        e.remote,
        e.remoteEvidence,
        JSON.stringify(e.requirements),
        e.verdict,
        e.summary,
        ts,
        check ? 'check' : 'triage',
        triage.score,
        triage.verdict,
      );
      markEvaluated.run(e.id);
      ids.push(e.id);
    });
  });
  return { saved: ids.length, ids, errors };
}
