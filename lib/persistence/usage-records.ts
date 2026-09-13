/**
 * The Postgres side of the usage ledger.
 *
 * The ledger used to exist only as `data/usage/*.jsonl` (lib/server/usage-storage.ts).
 * Files work for a single instance and are useless for the two things the
 * accounting layer is actually for: attributing spend per account (M1-6) and
 * surviving the deployment growing past one process (M1-4). Neither the file
 * nor the read path that consumes it can answer "how much did this tenant spend
 * yesterday" without loading every line of the month into memory.
 *
 * Backend selection lives in lib/server/usage-storage.ts, not here: these
 * functions take a `Queryable` and know nothing about how one was obtained. That
 * mirrors lib/persistence/stage-meta.ts and lib/persistence/owner-materials.ts,
 * and it is what lets the tests drive a real Postgres (PGlite) without a live
 * database.
 *
 * NO `owner_id` COLUMN YET, deliberately. Per-account attribution is the point of
 * this table, but usage is recorded deep inside `lib/ai/llm.ts` where no request
 * identity is in scope, so a column would be permanently NULL until the account
 * work (M1-6) threads an owner down to `callLLM`. Adding it later is one
 * `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` in the schema constant below —
 * the same forward-migration shape `stage_meta` already uses — so nothing is
 * gained by guessing the column now.
 */
import { splitSqlStatements, type Queryable } from '@openmaic/storage/document/pg';

/** A usage row, matching `UsageRecord` in lib/server/usage-storage.ts. */
export interface UsageRecordRow {
  id: string;
  /** Epoch millis, matching the JSONL shape the ledger started with. */
  createdAt: number;
  kind: string;
  source: string;
  providerId: string;
  modelId: string;
  modelString: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  reasoningTokens: number;
  quantity?: number;
  unit?: string;
}

/**
 * Epoch millis as DOUBLE PRECISION, not BIGINT, for consistency with every other
 * timestamp column in this schema family (stage_meta.published_at,
 * owner_material.created_at) — the JSONL ledger these rows came from stored
 * numbers, and the read path parses them back as numbers.
 */
export const USAGE_RECORDS_SCHEMA = `
CREATE TABLE IF NOT EXISTS usage_records (
  id TEXT PRIMARY KEY,
  created_at DOUBLE PRECISION NOT NULL,
  kind TEXT NOT NULL,
  source TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_string TEXT NOT NULL,
  input_tokens DOUBLE PRECISION NOT NULL DEFAULT 0,
  output_tokens DOUBLE PRECISION NOT NULL DEFAULT 0,
  cache_read_tokens DOUBLE PRECISION NOT NULL DEFAULT 0,
  cache_creation_tokens DOUBLE PRECISION NOT NULL DEFAULT 0,
  reasoning_tokens DOUBLE PRECISION NOT NULL DEFAULT 0,
  quantity DOUBLE PRECISION,
  unit TEXT,
  CONSTRAINT usage_records_kind_known CHECK (kind IN ('llm','image','video','tts','asr')),
  CONSTRAINT usage_records_unit_known
    CHECK (unit IS NULL OR unit IN ('token','image','second','character'))
);

-- The two access patterns the readers actually have: aggregate by day, and
-- aggregate by model. Both bound their scan by time, so created_at leads.
CREATE INDEX IF NOT EXISTS usage_records_created_idx
  ON usage_records (created_at);

CREATE INDEX IF NOT EXISTS usage_records_model_created_idx
  ON usage_records (model_string, created_at);
`;

export async function ensureUsageRecordsSchema(queryable: Queryable): Promise<void> {
  // splitSqlStatements (not split(';')) so a semicolon inside a comment or a
  // quoted string cannot cut a statement in half — the same reason
  // ensureOwnerMaterialSchema uses it.
  for (const statement of splitSqlStatements(USAGE_RECORDS_SCHEMA)) {
    await queryable.query(statement);
  }
}

interface RawUsageRecordRow extends Record<string, unknown> {
  id: string;
  created_at: number | string;
  kind: string;
  source: string;
  provider_id: string;
  model_id: string;
  model_string: string;
  input_tokens: number | string;
  output_tokens: number | string;
  cache_read_tokens: number | string;
  cache_creation_tokens: number | string;
  reasoning_tokens: number | string;
  quantity: number | string | null;
  unit: string | null;
}

/** Postgres returns DOUBLE PRECISION as number, but a string driver would not. */
function numberOf(value: number | string): number {
  return typeof value === 'number' ? value : Number(value);
}

function rowToRecord(row: RawUsageRecordRow): UsageRecordRow {
  return {
    id: row.id,
    createdAt: numberOf(row.created_at),
    kind: row.kind,
    source: row.source,
    providerId: row.provider_id,
    modelId: row.model_id,
    modelString: row.model_string,
    inputTokens: numberOf(row.input_tokens),
    outputTokens: numberOf(row.output_tokens),
    cacheReadTokens: numberOf(row.cache_read_tokens),
    cacheCreationTokens: numberOf(row.cache_creation_tokens),
    reasoningTokens: numberOf(row.reasoning_tokens),
    // Absent rather than null: the JSONL rows omitted these keys entirely, and
    // the readers distinguish "no quantity" from "quantity 0" only by presence.
    ...(row.quantity === null ? {} : { quantity: numberOf(row.quantity) }),
    ...(row.unit === null ? {} : { unit: row.unit }),
  };
}

/**
 * Insert one usage row.
 *
 * `ON CONFLICT DO NOTHING` rather than a plain INSERT: ids are
 * `<epochMs>-<counter>`, unique within a process but not across replicas, so two
 * instances can mint the same id in the same millisecond. Usage is analytics —
 * dropping a duplicate is better than failing the caller's request, and the
 * counter is what makes a collision vanishingly unlikely.
 */
export async function insertUsageRecord(
  queryable: Queryable,
  record: UsageRecordRow,
): Promise<void> {
  await queryable.query(
    `INSERT INTO usage_records (
       id, created_at, kind, source, provider_id, model_id, model_string,
       input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
       reasoning_tokens, quantity, unit
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (id) DO NOTHING`,
    [
      record.id,
      record.createdAt,
      record.kind,
      record.source,
      record.providerId,
      record.modelId,
      record.modelString,
      record.inputTokens,
      record.outputTokens,
      record.cacheReadTokens,
      record.cacheCreationTokens,
      record.reasoningTokens,
      record.quantity ?? null,
      record.unit ?? null,
    ],
  );
}

interface ReadOptions {
  /** Limit to specific YYYY-MM months (UTC), matching the JSONL reader's filter. */
  months?: string[];
  /** Ordering by time; ascending by default so a reader can stream. */
  order?: 'asc' | 'desc';
}

/**
 * UTC month boundaries as epoch millis, derived the same way the JSONL reader
 * derives its file name, so both backends agree on what "2026-09" covers.
 * Returns undefined for a malformed month, which the caller drops.
 */
function monthRange(month: string): [number, number] | undefined {
  const match = /^(\d{4})-(\d{2})$/.exec(month.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return undefined;
  return [Date.UTC(year, monthIndex, 1), Date.UTC(year, monthIndex + 1, 1)];
}

/**
 * Read usage rows, oldest first by default.
 *
 * Unbounded on purpose, matching `readUsageRecords`: the one caller
 * (app/api/usage/route.ts) aggregates everything it can see. Bounding this is
 * part of the same work as bounding the aggregate, not something to
 * half-implement here.
 */
export async function readUsageRecordsFromDb(
  queryable: Queryable,
  options: ReadOptions = {},
): Promise<UsageRecordRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  // One range per requested month rather than a min/max span, so a request like
  // "2026-01,2026-09" cannot silently include the eight months in between.
  const requested = options.months ?? [];
  const ranges = requested.map(monthRange).filter((range) => range !== undefined);
  if (requested.length > 0 && ranges.length === 0) {
    // Months were asked for and none parsed. Returning everything here would be
    // the dangerous direction — a report scoped to one month would silently show
    // the whole history — so this answers empty, which is also what the JSONL
    // reader does (an unmatched name selects no file).
    return [];
  }
  if (ranges.length > 0) {
    const clauses = ranges.map(([from, to]) => {
      params.push(from, to);
      return `(created_at >= $${params.length - 1} AND created_at < $${params.length})`;
    });
    conditions.push(`(${clauses.join(' OR ')})`);
  }

  const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
  const direction = options.order === 'desc' ? 'DESC' : 'ASC';
  const result = await queryable.query<RawUsageRecordRow>(
    `SELECT id, created_at, kind, source, provider_id, model_id, model_string,
            input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
            reasoning_tokens, quantity, unit
       FROM usage_records${where}
      ORDER BY created_at ${direction}`,
    params,
  );
  return result.rows.map(rowToRecord);
}
