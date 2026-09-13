/**
 * The usage ledger's Postgres backend, against a real Postgres (PGlite).
 *
 * PGlite rather than `PG_CONTRACT_URL`: that variable is unset on a normal
 * developer machine, so the `describe.skipIf` contract tests silently skip and
 * prove nothing locally. PGlite is an in-process Postgres, so these actually run
 * — the schema constant, the CHECK constraints, and the parameter types are all
 * exercised for real.
 */
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Queryable } from '@openmaic/storage/document/pg';

import {
  ensureUsageRecordsSchema,
  insertUsageRecord,
  readUsageRecordsFromDb,
  type UsageRecordRow,
} from '@/lib/persistence/usage-records';

let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.waitReady;
  await ensureUsageRecordsSchema(db as unknown as Queryable);
});

afterEach(async () => {
  await db.close();
});

function row(overrides: Partial<UsageRecordRow> = {}): UsageRecordRow {
  return {
    id: 'r1',
    createdAt: Date.UTC(2026, 8, 13, 12),
    kind: 'llm',
    source: 'generate-classroom',
    providerId: 'qwen',
    modelId: 'qwen3.7-plus',
    modelString: 'qwen:qwen3.7-plus',
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
    ...overrides,
  };
}

const queryable = () => db as unknown as Queryable;

describe('ensureUsageRecordsSchema', () => {
  it('is idempotent, so it can run on every boot', async () => {
    await ensureUsageRecordsSchema(queryable());
    await ensureUsageRecordsSchema(queryable());
    const result = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'usage_records'`,
    );
    expect(result.rows[0]!.n).toBe(1);
  });

  it('rejects an unknown kind at the database, not just in TypeScript', async () => {
    await expect(
      db.query(
        `INSERT INTO usage_records (id, created_at, kind, source, provider_id, model_id, model_string)
         VALUES ('bad', 1, 'telepathy', 'x', 'p', 'm', 'p:m')`,
      ),
    ).rejects.toThrow(/usage_records_kind_known/);
  });
});

describe('insertUsageRecord / readUsageRecordsFromDb', () => {
  it('round-trips every field', async () => {
    await insertUsageRecord(queryable(), row({ quantity: 3, unit: 'image', kind: 'image' }));

    const [stored] = await readUsageRecordsFromDb(queryable());

    expect(stored).toEqual({
      id: 'r1',
      createdAt: Date.UTC(2026, 8, 13, 12),
      kind: 'image',
      source: 'generate-classroom',
      providerId: 'qwen',
      modelId: 'qwen3.7-plus',
      modelString: 'qwen:qwen3.7-plus',
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      reasoningTokens: 0,
      quantity: 3,
      unit: 'image',
    });
  });

  it('omits quantity/unit rather than storing nulls, matching the JSONL shape', async () => {
    // The readers tell "no quantity" from "quantity 0" by whether the key is
    // there, so a null leaking through would change their arithmetic.
    await insertUsageRecord(queryable(), row());

    const [stored] = await readUsageRecordsFromDb(queryable());

    expect(stored).not.toHaveProperty('quantity');
    expect(stored).not.toHaveProperty('unit');
  });

  it('keeps a zero quantity, which is a real value and not an absence', async () => {
    await insertUsageRecord(queryable(), row({ kind: 'tts', quantity: 0, unit: 'character' }));

    const [stored] = await readUsageRecordsFromDb(queryable());

    expect(stored!.quantity).toBe(0);
    expect(stored!.unit).toBe('character');
  });

  it('returns rows oldest first', async () => {
    await insertUsageRecord(queryable(), row({ id: 'newer', createdAt: 2_000 }));
    await insertUsageRecord(queryable(), row({ id: 'older', createdAt: 1_000 }));

    const stored = await readUsageRecordsFromDb(queryable());

    expect(stored.map((r) => r.id)).toEqual(['older', 'newer']);
  });

  it('ignores a duplicate id instead of failing the caller', async () => {
    // Ids are `<epochMs>-<counter>`, unique per process but not across replicas,
    // so a collision is possible and must not break a generation.
    await insertUsageRecord(queryable(), row());
    await insertUsageRecord(queryable(), row({ inputTokens: 999 }));

    const stored = await readUsageRecordsFromDb(queryable());

    expect(stored).toHaveLength(1);
    expect(stored[0]!.inputTokens).toBe(100);
  });
});

describe('readUsageRecordsFromDb month filter', () => {
  beforeEach(async () => {
    await insertUsageRecord(queryable(), row({ id: 'sep', createdAt: Date.UTC(2026, 8, 13) }));
    await insertUsageRecord(
      queryable(),
      row({ id: 'aug', createdAt: Date.UTC(2026, 7, 31, 23, 59) }),
    );
    await insertUsageRecord(queryable(), row({ id: 'jan', createdAt: Date.UTC(2026, 0, 1) }));
  });

  it('selects whole UTC months, boundaries included', async () => {
    const stored = await readUsageRecordsFromDb(queryable(), { months: ['2026-09'] });

    expect(stored.map((r) => r.id)).toEqual(['sep']);
  });

  it('does not span the gap between two requested months', async () => {
    // A min/max range would quietly include August here; a per-month range does
    // not. The JSONL reader has the same property because it picks files.
    const stored = await readUsageRecordsFromDb(queryable(), { months: ['2026-01', '2026-09'] });

    expect(stored.map((r) => r.id)).toEqual(['jan', 'sep']);
  });

  it('answers empty for a malformed month rather than matching everything', async () => {
    // The JSONL reader selects files by name prefix, so an unmatched name finds
    // no file and returns nothing. Returning all three rows here would let a
    // report scoped to one month silently show the whole history.
    const stored = await readUsageRecordsFromDb(queryable(), { months: ['not-a-month'] });

    expect(stored).toEqual([]);
  });

  it('reads everything when no months are given', async () => {
    const stored = await readUsageRecordsFromDb(queryable());

    expect(stored.map((r) => r.id)).toEqual(['jan', 'aug', 'sep']);
  });
});
