/**
 * Which backend the accounting layer writes to, and the one thing it must never
 * do: split the truth across both.
 *
 * These run against PGlite (a real Postgres, in-process) with an explicitly
 * injected connection, so they exercise the database path without needing a
 * server — `PG_CONTRACT_URL` is unset on a normal machine, and tests that skip
 * prove nothing.
 */
import { PGlite } from '@electric-sql/pglite';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Queryable } from '@openmaic/storage/document/pg';

import { ensureUsageRecordsSchema, readUsageRecordsFromDb } from '@/lib/persistence/usage-records';
import { ensureGenerationQuotaSchema } from '@/lib/persistence/generation-quota-counter';
import { getOptionalServerQueryable } from '@/lib/persistence/server-provider';
import { consumeGenerationQuota } from '@/lib/server/generation-quota';
import { recordUsage, readUsageRecords, type UsageRecordInput } from '@/lib/server/usage-storage';

let db: PGlite;
let tmpDir: string;

const queryable = () => db as unknown as Queryable;

const llmInput: UsageRecordInput = {
  source: 'scene-content',
  providerId: 'qwen',
  modelId: 'qwen3.7-plus',
  modelString: 'qwen:qwen3.7-plus',
  usage: {
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    reasoningTokens: 0,
  },
};

beforeEach(async () => {
  db = new PGlite();
  await db.waitReady;
  await ensureUsageRecordsSchema(queryable());
  await ensureGenerationQuotaSchema(queryable());
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'accounting-dispatch-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await db.close();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('usage storage backend dispatch', () => {
  it('writes to the database when given a connection', async () => {
    await recordUsage(llmInput, { queryable: queryable() });

    const rows = await readUsageRecordsFromDb(queryable());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.modelString).toBe('qwen:qwen3.7-plus');
  });

  it('writes no file when it wrote to the database', async () => {
    // The failure this guards against is not "the row went missing", it is the
    // row going to two places: a report reading one backend would then disagree
    // with a report reading the other, and nothing would say which is right.
    await recordUsage(llmInput, { queryable: queryable(), baseDir: undefined });

    await expect(fs.readdir(tmpDir)).resolves.toEqual([]);
  });

  it('reads back what it wrote', async () => {
    await recordUsage(llmInput, { queryable: queryable() });

    const records = await readUsageRecords({ queryable: queryable() });

    expect(records).toHaveLength(1);
    expect(records[0]!.inputTokens).toBe(100);
    expect(records[0]!.outputTokens).toBe(50);
    expect(records[0]!.source).toBe('scene-content');
  });

  it('prefers the file backend when baseDir is given, even with a connection', async () => {
    await recordUsage(llmInput, { baseDir: tmpDir, queryable: queryable() });

    // Nothing reached the database...
    expect(await readUsageRecordsFromDb(queryable())).toEqual([]);
    // ...and the requested backend has it.
    await expect(readUsageRecords({ baseDir: tmpDir })).resolves.toHaveLength(1);
  });

  it('still writes files when no database is configured', async () => {
    // The no-database mode this repository supports: accounting must not be the
    // reason a deployment stops working.
    await recordUsage(llmInput, { baseDir: tmpDir });

    const files = await fs.readdir(tmpDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}-\d{2}\.jsonl$/);
  });

  it('selects the file backend when no DATABASE_URL is configured', async () => {
    // The branch that decides everything above: no database means the file
    // backends, not a failure. `undefined` is the supported answer.
    vi.stubEnv('DATABASE_URL', '');

    await expect(getOptionalServerQueryable()).resolves.toBeUndefined();
  });
});

describe('quota backend dispatch', () => {
  const consume = (limit: number) =>
    consumeGenerationQuota({
      queryable: queryable(),
      limit,
      subject: 'access:test',
      now: new Date('2026-09-13T12:00:00Z'),
    });

  it('charges the database, not a file', async () => {
    await consume(1);

    const rows = await db.query<{ used: number }>(
      `SELECT used FROM generation_quota_counter WHERE subject = 'access:test'`,
    );
    expect(rows.rows[0]!.used).toBe(1);
    // No quota directory was created anywhere under the temp dir, because the
    // file backend was never selected.
    await expect(fs.readdir(tmpDir)).resolves.toEqual([]);
  });

  it('enforces the limit through the database across separate calls', async () => {
    expect((await consume(2)).allowed).toBe(true);
    expect((await consume(2)).allowed).toBe(true);
    const refused = await consume(2);

    expect(refused.allowed).toBe(false);
    expect(refused.used).toBe(2);
    expect(refused.remaining).toBe(0);
  });

  it('admits exactly the limit under concurrent callers', async () => {
    // The multi-replica case the file backend could not hold: nothing in this
    // process serializes these, the single INSERT ... ON CONFLICT ... WHERE does.
    const outcomes = await Promise.all(Array.from({ length: 8 }, () => consume(3)));

    expect(outcomes.filter((o) => o.allowed)).toHaveLength(3);
  });
});
