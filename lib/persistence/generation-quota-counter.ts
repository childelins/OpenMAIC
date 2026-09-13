/**
 * The Postgres side of the daily generation quota.
 *
 * `lib/server/generation-quota.ts` keeps its counter in `data/quota/<day>.jsonl`,
 * which is durable across a restart but per-instance: two replicas each keep
 * their own file, so a caller gets `limit × replicas`. It also needs an
 * in-process promise chain to stop two concurrent requests from both reading
 * `used = limit - 1` and both being admitted. Both problems are the same
 * problem — the read-check-write is not atomic — and here it is a single
 * statement, so neither exists.
 *
 * The admission is one `INSERT ... ON CONFLICT DO UPDATE ... WHERE used < $limit
 * RETURNING used`:
 *
 *  - no conflicting row  → the insert succeeds and returns 1
 *  - a row below the cap → the update succeeds and returns the new count
 *  - a row AT the cap    → the `WHERE` refuses the update, no row is returned,
 *                          and nothing was written
 *
 * A refused request therefore does not consume quota, which is the property the
 * file backend was tested for and this one gets from the database rather than
 * from careful ordering.
 *
 * Backend selection stays in lib/server/generation-quota.ts. These functions
 * take a `Queryable` and know nothing about where it came from.
 */
import { splitSqlStatements, type Queryable } from '@openmaic/storage/document/pg';

/**
 * One row per (tenant, UTC day). `subject` is the same string the file backend
 * keys on: a digest of the access code, never the code itself.
 *
 * `day` is a DATE rather than the `YYYY-MM-DD` text the file name carries, so
 * "yesterday" is a comparison the database can do and an operator can read.
 */
export const GENERATION_QUOTA_SCHEMA = `
CREATE TABLE IF NOT EXISTS generation_quota_counter (
  subject TEXT NOT NULL,
  day DATE NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject, day),
  CONSTRAINT generation_quota_counter_used_nonnegative CHECK (used >= 0)
);
`;

export async function ensureGenerationQuotaSchema(queryable: Queryable): Promise<void> {
  for (const statement of splitSqlStatements(GENERATION_QUOTA_SCHEMA)) {
    await queryable.query(statement);
  }
}

export interface QuotaAdmission {
  /** Whether this request was admitted (and charged). */
  allowed: boolean;
  /** Admissions for this subject in this UTC day AFTER the call. */
  used: number;
}

/**
 * Check the quota and reserve one admission, atomically.
 *
 * `day` is the UTC calendar day as `YYYY-MM-DD`; Postgres parses it into the
 * DATE column. `limit` must be positive — a zero or missing limit means the
 * caller disabled enforcement and should not be here at all.
 */
export async function admitGeneration(
  queryable: Queryable,
  params: { subject: string; day: string; limit: number },
): Promise<QuotaAdmission> {
  const admitted = await queryable.query<{ used: number | string }>(
    `INSERT INTO generation_quota_counter (subject, day, used)
     VALUES ($1, $2, 1)
     ON CONFLICT (subject, day) DO UPDATE
        SET used = generation_quota_counter.used + 1
      WHERE generation_quota_counter.used < $3
     RETURNING used`,
    [params.subject, params.day, params.limit],
  );

  if (admitted.rows.length > 0) {
    return { allowed: true, used: Number(admitted.rows[0]!.used) };
  }

  // Refused: the counter is at (or above) the limit. Read it back so the caller
  // can report what the user actually hit — the refused statement returned
  // nothing by design, and a limit lowered mid-day can leave `used > limit`.
  const current = await queryable.query<{ used: number | string }>(
    `SELECT used FROM generation_quota_counter WHERE subject = $1 AND day = $2`,
    [params.subject, params.day],
  );
  const used = current.rows[0] === undefined ? 0 : Number(current.rows[0].used);
  return { allowed: false, used };
}

/**
 * Current count without consuming anything.
 *
 * Exists for the callers that need to describe the state (a status endpoint, an
 * operator check) and for tests that assert a refusal wrote nothing.
 */
export async function readQuotaUsage(
  queryable: Queryable,
  params: { subject: string; day: string },
): Promise<number> {
  const result = await queryable.query<{ used: number | string }>(
    `SELECT used FROM generation_quota_counter WHERE subject = $1 AND day = $2`,
    [params.subject, params.day],
  );
  return result.rows[0] === undefined ? 0 : Number(result.rows[0].used);
}
