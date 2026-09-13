/**
 * The quota counter's Postgres backend, against a real Postgres (PGlite).
 *
 * The property under test is the one the file backend needed an in-process
 * promise chain to approximate and could not guarantee across processes: the
 * check and the increment are one statement, so the count can never exceed the
 * limit however the callers interleave.
 */
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Queryable } from '@openmaic/storage/document/pg';

import {
  admitGeneration,
  ensureGenerationQuotaSchema,
  readQuotaUsage,
} from '@/lib/persistence/generation-quota-counter';

let db: PGlite;

const DAY = '2026-09-13';
const OTHER_DAY = '2026-09-14';
const SUBJECT = 'access:0123456789abcdef';

beforeEach(async () => {
  db = new PGlite();
  await db.waitReady;
  await ensureGenerationQuotaSchema(db as unknown as Queryable);
});

afterEach(async () => {
  await db.close();
});

const queryable = () => db as unknown as Queryable;
const admit = (limit: number, subject = SUBJECT, day = DAY) =>
  admitGeneration(queryable(), { subject, day, limit });

describe('ensureGenerationQuotaSchema', () => {
  it('is idempotent, so it can run on every boot', async () => {
    await ensureGenerationQuotaSchema(queryable());
    await ensureGenerationQuotaSchema(queryable());
    const result = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.tables
        WHERE table_name = 'generation_quota_counter'`,
    );
    expect(result.rows[0]!.n).toBe(1);
  });
});

describe('admitGeneration', () => {
  it('admits up to the limit and refuses the next request', async () => {
    expect(await admit(2)).toEqual({ allowed: true, used: 1 });
    expect(await admit(2)).toEqual({ allowed: true, used: 2 });
    expect(await admit(2)).toEqual({ allowed: false, used: 2 });
  });

  it('writes nothing when it refuses', async () => {
    await admit(1);
    await admit(1);

    // The refused statement matched no row to update, so the counter is
    // untouched. This is what keeps a locked-out caller from consuming another
    // caller's allowance by retrying.
    expect(await readQuotaUsage(queryable(), { subject: SUBJECT, day: DAY })).toBe(1);
  });

  it('admits exactly the limit under concurrent callers', async () => {
    // Ten callers race for five slots. Each admission is a single statement, so
    // the database serializes them and the count cannot overshoot — the property
    // the file backend needed a promise chain for, and could not hold across
    // processes.
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => admit(5)));

    expect(outcomes.filter((o) => o.allowed)).toHaveLength(5);
    expect(outcomes.filter((o) => !o.allowed)).toHaveLength(5);
    expect(await readQuotaUsage(queryable(), { subject: SUBJECT, day: DAY })).toBe(5);
  });

  it('keeps subjects independent', async () => {
    expect((await admit(1, 'access:alice')).allowed).toBe(true);
    expect((await admit(1, 'access:alice')).allowed).toBe(false);
    // The tenant boundary: one exhausted caller must not exhaust another. This is
    // what makes the counter per-account once M1-6 passes `user:<id>`.
    expect((await admit(1, 'access:bob')).allowed).toBe(true);
  });

  it('keeps UTC days independent', async () => {
    expect((await admit(1, SUBJECT, DAY)).allowed).toBe(true);
    expect((await admit(1, SUBJECT, DAY)).allowed).toBe(false);
    expect((await admit(1, SUBJECT, OTHER_DAY)).allowed).toBe(true);
  });

  it('reports a lowered limit honestly when the counter is already above it', async () => {
    await admit(5);
    await admit(5);
    await admit(5);

    // An operator who drops the limit mid-day leaves used > limit. Reporting the
    // real count beats reporting the limit, which would understate the spend.
    expect(await admit(1)).toEqual({ allowed: false, used: 3 });
  });
});

describe('readQuotaUsage', () => {
  it('is zero for a subject that has never generated', async () => {
    expect(await readQuotaUsage(queryable(), { subject: 'access:nobody', day: DAY })).toBe(0);
  });

  it('does not consume anything', async () => {
    await admit(5);

    expect(await readQuotaUsage(queryable(), { subject: SUBJECT, day: DAY })).toBe(1);
    expect(await readQuotaUsage(queryable(), { subject: SUBJECT, day: DAY })).toBe(1);
  });
});
