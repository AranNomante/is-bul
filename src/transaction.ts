import type { DatabaseSync } from 'node:sqlite';

/** Runs `fn` as one transaction: all of its writes are kept, or none when it throws. */
export function transaction(db: DatabaseSync, fn: () => void): void {
  // IMMEDIATE: a transaction that reads first and writes later fails at once, without waiting, when another command wrote in between.
  db.exec('BEGIN IMMEDIATE');
  try {
    fn();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
