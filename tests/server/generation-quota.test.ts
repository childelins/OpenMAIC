/**
 * The daily generation quota.
 *
 * M0 measured that the documented ceiling — live-demo.md's "10 generations per
 * day" and its `403 Daily quota exhausted` — existed nowhere in the repository,
 * which made one sentence from one caller an unbounded LLM spend. These tests
 * pin the ceiling's shape: the limit, the day boundary, the tenant it charges,
 * and the fact that it survives a restart.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import {
  consumeGenerationQuota,
  dailyQuotaLimit,
  quotaHeaders,
  quotaSubject,
} from '@/lib/server/generation-quota';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quota-test-'));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

/** A fixed instant mid-UTC-day, so day rollover is testable without waiting. */
const NOON = new Date('2026-09-13T12:00:00.000Z');
const NEXT_DAY = new Date('2026-09-14T00:00:00.001Z');

describe('dailyQuotaLimit', () => {
  it('defaults to the documented 10 per day when unset or empty', () => {
    expect(dailyQuotaLimit(undefined)).toBe(10);
    expect(dailyQuotaLimit('')).toBe(10);
    expect(dailyQuotaLimit('   ')).toBe(10);
  });

  it('honors an explicit limit', () => {
    expect(dailyQuotaLimit('3')).toBe(3);
    expect(dailyQuotaLimit(' 25 ')).toBe(25);
  });

  it('treats 0 as enforcement off, not as "nobody may generate"', () => {
    expect(dailyQuotaLimit('0')).toBe(0);
  });

  it('falls back to the default on a typo rather than silently lifting the cap', () => {
    // The dangerous failure mode for a spend cap is a value that reads as
    // "unlimited" to the operator and as something else to the parser.
    expect(dailyQuotaLimit('unlimited')).toBe(10);
    expect(dailyQuotaLimit('-5')).toBe(10);
    expect(dailyQuotaLimit('NaN')).toBe(10);
  });
});

describe('consumeGenerationQuota', () => {
  const call = (limit: number, subject = 'access:test', now = NOON) =>
    consumeGenerationQuota({ baseDir: tmpDir, limit, subject, now });

  it('admits generations up to the limit and refuses the next one', async () => {
    expect((await call(2)).allowed).toBe(true);
    expect((await call(2)).allowed).toBe(true);

    const refused = await call(2);
    expect(refused.allowed).toBe(false);
    expect(refused.used).toBe(2);
    expect(refused.remaining).toBe(0);
  });

  it('reports the remaining allowance on each admission', async () => {
    expect((await call(3)).remaining).toBe(2);
    expect((await call(3)).remaining).toBe(1);
    expect((await call(3)).remaining).toBe(0);
    expect((await call(3)).allowed).toBe(false);
  });

  it('counts each subject separately', async () => {
    expect((await call(1, 'access:alice')).allowed).toBe(true);
    expect((await call(1, 'access:alice')).allowed).toBe(false);
    // A different tenant is unaffected — this is what makes the counter a
    // per-caller one once M1-6 passes `user:<id>` as the subject.
    expect((await call(1, 'access:bob')).allowed).toBe(true);
  });

  it('resets at the UTC day boundary', async () => {
    expect((await call(1, 'access:test', NOON)).allowed).toBe(true);
    expect((await call(1, 'access:test', NOON)).allowed).toBe(false);
    // A new UTC day is a new bucket.
    expect((await call(1, 'access:test', NEXT_DAY)).allowed).toBe(true);
  });

  it('rolls over at UTC midnight, not at local midnight', async () => {
    const justBefore = new Date('2026-09-13T23:59:59.999Z');
    const justAfter = new Date('2026-09-14T00:00:00.000Z');
    expect((await call(1, 'access:test', justBefore)).allowed).toBe(true);
    expect((await call(1, 'access:test', justBefore)).allowed).toBe(false);
    expect((await call(1, 'access:test', justAfter)).allowed).toBe(true);
  });

  it('survives a restart — state is on disk, not in the module', async () => {
    expect((await call(1)).allowed).toBe(true);
    // A second "instance" reads the same directory; nothing is held in memory
    // between these calls beyond the promise chain, which has settled.
    const afterRestart = await consumeGenerationQuota({
      baseDir: tmpDir,
      limit: 1,
      subject: 'access:test',
      now: NOON,
    });
    expect(afterRestart.allowed).toBe(false);
    expect(afterRestart.used).toBe(1);
  });

  it('admits exactly the limit under concurrent callers', async () => {
    const decisions = await Promise.all(Array.from({ length: 12 }, () => call(5, 'access:racers')));
    expect(decisions.filter((d) => d.allowed)).toHaveLength(5);
    expect(decisions.filter((d) => !d.allowed)).toHaveLength(7);
  });

  it('admits every request when enforcement is off (limit 0)', async () => {
    for (let i = 0; i < 3; i += 1) {
      const decision = await call(0);
      expect(decision.allowed).toBe(true);
      expect(decision.limit).toBeNull();
      expect(decision.remaining).toBeNull();
    }
  });

  it('writes nothing when enforcement is off', async () => {
    await call(0);
    await expect(fs.readdir(tmpDir)).resolves.toEqual([]);
  });

  it('reports when the counter resets', async () => {
    const decision = await call(1);
    expect(decision.resetsAt.toISOString()).toBe('2026-09-14T00:00:00.000Z');
  });
});

describe('quotaSubject', () => {
  it('never stores the access code itself', async () => {
    const secret = 'sk-super-secret-access-code';
    const subject = quotaSubject(secret);
    expect(subject).not.toContain(secret);
    expect(subject).toMatch(/^access:[0-9a-f]{16}$/);

    // End to end: the ledger on disk must not contain the secret either.
    await consumeGenerationQuota({ baseDir: tmpDir, limit: 5, subject, now: NOON });
    const written = await fs.readFile(path.join(tmpDir, '2026-09-13.jsonl'), 'utf-8');
    expect(written).not.toContain(secret);
    expect(written).toContain(subject);
  });

  it('is stable for the same code and distinct across codes', () => {
    expect(quotaSubject('code-a')).toBe(quotaSubject('code-a'));
    expect(quotaSubject('code-a')).not.toBe(quotaSubject('code-b'));
  });

  it('falls back to one shared bucket when no code is configured', () => {
    // An open deployment has nothing to partition by. Naming that honestly beats
    // inventing a per-caller identity the server cannot verify.
    expect(quotaSubject(undefined)).toBe('access:unset');
    expect(quotaSubject('')).toBe('access:unset');
  });
});

describe('quotaHeaders', () => {
  it('advertises the ceiling so a caller can see it coming', () => {
    const headers = quotaHeaders({
      allowed: true,
      subject: 'access:x',
      limit: 10,
      used: 3,
      remaining: 7,
      resetsAt: new Date(Date.now() + 60_000),
    });
    expect(headers['RateLimit-Limit']).toBe('10');
    expect(headers['RateLimit-Remaining']).toBe('7');
    expect(Number(headers['RateLimit-Reset'])).toBeGreaterThan(0);
  });

  it('says nothing when the limit is not enforced', () => {
    // Advertising a limit that is not enforced is worse than advertising none.
    expect(
      quotaHeaders({
        allowed: true,
        subject: 'access:x',
        limit: null,
        used: 0,
        remaining: null,
        resetsAt: new Date(),
      }),
    ).toEqual({});
  });
});
