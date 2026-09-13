/**
 * The daily generation quota — the spend cap the skill docs promise and the
 * repository did not have.
 *
 * `skills/openmaic/references/live-demo.md` documents "10 generations per day"
 * and a `403 Daily quota exhausted`. M0 measured that no counter, no limit and
 * no 403 arm existed anywhere (findings Q3), which made "a student types one
 * sentence and gets a classroom" an unbounded LLM spend endpoint. This module
 * is the missing ceiling.
 *
 * ── What the subject is, and why it is not the student ───────────────────────
 *
 * A quota is only as good as the identity it counts. The obvious candidate —
 * the `anonymous_id` cookie that `lib/server/agent-runtime/owner.ts` already
 * mints — is unusable HERE, deliberately: it is client-supplied, so a caller
 * can take a fresh allotment per request by inventing a new UUID. A quota that
 * the thing being limited controls is not a quota.
 *
 * The only thing a caller cannot mint is the access code it authenticated with,
 * so that is the subject. Bearer auth (proxy.ts) is what makes this credential
 * explicit and stable for non-browser callers; before it existed they could not
 * get in at all.
 *
 * Consequence, stated plainly rather than discovered later: with one
 * `ACCESS_CODE` per deployment the limit is per DEPLOYMENT, not per student. Ten
 * students do not get ten each. Per-student fairness requires accounts, which is
 * M1-6 — `resolveRequestOwnerId`'s `authenticatedOwnerId` is the seam, and this
 * module already takes `subject` as a parameter so that step only has to pass
 * `user:<id>`. Until then, an operator running a classroom raises
 * `GENERATION_DAILY_QUOTA`.
 *
 * ── Counting admissions, not successes ──────────────────────────────────────
 *
 * A generation is charged when it is admitted, not when it succeeds. A failed
 * run has usually spent tokens already, and this is a cost control rather than a
 * success meter; charging only successes would let a caller loop on a prompt
 * that reliably fails after the first LLM call.
 *
 * ── Persistence, and its limit ──────────────────────────────────────────────
 *
 * Two backends, chosen by `DATABASE_URL` (see getOptionalServerQueryable):
 *
 * | configured | counter lives in | multi-replica                       |
 * |------------|-----------------|------------------------------------|
 * | yes        | Postgres        | correct — the admission is one atomic statement |
 * | no         | `data/quota/<day>.jsonl` | per-instance: N replicas allow N × the limit |
 *
 * The file backend stays because this repository runs without `DATABASE_URL`, and
 * a quota is not a good reason to start refusing to work. It is also the
 * backend the file-backed tests exercise directly.
 *
 * There is no fallback in the other direction: with a database configured, a
 * failing query is an error. Accounting half in Postgres and half on disk is
 * harder to notice than a visible failure, and it is the outcome that would make
 * the limit meaningless.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { Queryable } from '@openmaic/storage/document/pg';

import { createLogger } from '@/lib/logger';

const log = createLogger('GenerationQuota');

/**
 * The database connection, when one is configured, loaded on demand.
 *
 * Dynamic for the same reason as in lib/server/usage-storage.ts: this module is
 * on the generation request path, and a static import of the persistence layer
 * would pull the `pg` driver and the storage package into every consumer
 * (including test processes) to serve the ones that have a database.
 */
async function optionalQueryable(explicit?: Queryable): Promise<Queryable | undefined> {
  if (explicit) return explicit;
  const { getOptionalServerQueryable } = await import('@/lib/persistence/server-provider');
  return getOptionalServerQueryable();
}

/** live-demo.md: "10 generations per day, independent of web UI quota". */
const DEFAULT_DAILY_LIMIT = 10;

/** One admission line, appended per admitted generation. No credential ever lands here. */
interface QuotaAdmission {
  /** Admission time (epoch ms); the UTC day of this value is the bucket. */
  at: number;
  subject: string;
}

export interface QuotaDecision {
  allowed: boolean;
  /** The tenant charged. See the module header for why it is the access code. */
  subject: string;
  /** Effective daily limit; null when enforcement is off. */
  limit: number | null;
  /** Admissions already recorded for this subject in the current UTC day. */
  used: number;
  remaining: number | null;
  /** When the counter rolls over (next UTC midnight). */
  resetsAt: Date;
}

interface QuotaOptions {
  /** Base directory for the quota ledger; defaults to `data/quota`. Forces the file backend. */
  baseDir?: string;
  /** Injected clock for deterministic tests. */
  now?: Date;
  /** Override the subject (M1-6 passes `user:<id>` here). */
  subject?: string;
  /** Override the limit. */
  limit?: number;
  /**
   * Explicit database connection, for callers that already hold one and for
   * tests. Omitted, the backend is chosen by `DATABASE_URL`.
   */
  queryable?: Queryable;
}

function quotaDir(baseDir?: string): string {
  return baseDir ?? path.join(process.cwd(), 'data', 'quota');
}

/** UTC day boundaries, matching the usage ledger's UTC monthly files. */
function dayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function dayFile(dir: string, now: Date): string {
  return path.join(dir, `${dayKey(now)}.jsonl`);
}

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/**
 * Effective daily limit.
 *
 * - unset/empty → 10, the documented contract
 * - positive integer → that limit
 * - `0` → enforcement OFF. An operator running a whole classroom has no other
 *   way to say "no cap", and the alternative reading (0 = nobody may generate)
 *   is not a useful configuration for a quota knob. `.env.example` says this
 *   outright because it is a footgun by nature.
 * - anything else → the default, so a typo cannot silently lift the cap.
 */
export function dailyQuotaLimit(
  raw: string | undefined = process.env.GENERATION_DAILY_QUOTA,
): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_DAILY_LIMIT;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_DAILY_LIMIT;
  return Math.floor(parsed);
}

/**
 * The tenant a generation is charged to: a digest of the access code.
 *
 * Digested rather than stored raw so the quota ledger — a plain file anyone with
 * shell access can read — never holds the deployment's shared secret.
 */
export function quotaSubject(accessCode: string | undefined = process.env.ACCESS_CODE): string {
  if (!accessCode) {
    // Open deployment: there is nothing to partition by, so every caller shares
    // one bucket. Naming it honestly beats pretending there is a tenant.
    return 'access:unset';
  }
  return `access:${createHash('sha256').update(accessCode).digest('hex').slice(0, 16)}`;
}

/**
 * Serialize check-then-append per subject within this process.
 *
 * Without it, two concurrent POSTs both read `used = limit - 1`, both decide
 * they fit, and both append — admitting one over the cap. A promise chain is
 * sufficient because the server is a single process; it is NOT a distributed
 * lock, and the multi-replica caveat in the module header stands.
 */
const inFlight = new Map<string, Promise<void>>();

async function serialize<T>(subject: string, task: () => Promise<T>): Promise<T> {
  const previous = inFlight.get(subject) ?? Promise.resolve();
  const run = previous.then(task, task);
  // A failure must not wedge every later request for this subject, so the chain
  // that is tracked always settles successfully.
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  inFlight.set(subject, tail);
  void tail.then(() => {
    if (inFlight.get(subject) === tail) inFlight.delete(subject);
  });
  return run;
}

/**
 * Admissions for this subject in the current UTC day.
 *
 * A missing file is zero. Any other read failure propagates: silently reporting
 * zero would hand an unlimited allowance to every request for as long as the
 * disk is unhappy, which is precisely the failure a spend cap must not have.
 */
async function countAdmissions(dir: string, now: Date, subject: string): Promise<number> {
  let content: string;
  try {
    content = await fs.readFile(dayFile(dir, now), 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw err;
  }

  let used = 0;
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as QuotaAdmission;
      if (row.subject === subject) used += 1;
    } catch {
      // Tolerate a torn final line rather than failing the whole counter.
    }
  }
  return used;
}

async function appendAdmission(dir: string, now: Date, subject: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const row: QuotaAdmission = { at: now.getTime(), subject };
  await fs.appendFile(dayFile(dir, now), `${JSON.stringify(row)}\n`, 'utf-8');
}

/**
 * Check the daily quota and, when it fits, reserve one admission.
 *
 * Called before the job is created, so an exhausted caller cannot queue work.
 * Throws only when the ledger itself cannot be written — the route turns that
 * into a 500. Fail loud: quietly allowing the request would remove the cap
 * exactly when the deployment is already unwell.
 */
export async function consumeGenerationQuota(options: QuotaOptions = {}): Promise<QuotaDecision> {
  const now = options.now ?? new Date();
  const subject = options.subject ?? quotaSubject();
  const configured = options.limit ?? dailyQuotaLimit();
  const resetsAt = nextUtcMidnight(now);

  if (configured === 0) {
    return { allowed: true, subject, limit: null, used: 0, remaining: null, resetsAt };
  }

  // `baseDir` pins the file backend, so a caller that asks for files gets files
  // even on a database-configured deployment (tests rely on this).
  const queryable = options.baseDir ? undefined : await optionalQueryable(options.queryable);

  if (queryable) {
    const { admitGeneration } = await import('@/lib/persistence/generation-quota-counter');
    const admission = await admitGeneration(queryable, {
      subject,
      day: dayKey(now),
      limit: configured,
    });
    if (!admission.allowed) {
      log.warn(
        `Daily quota exhausted for ${subject}: ${admission.used}/${configured} used (UTC day)`,
      );
    }
    return {
      allowed: admission.allowed,
      subject,
      limit: configured,
      used: admission.used,
      remaining: Math.max(0, configured - admission.used),
      resetsAt,
    };
  }

  const dir = quotaDir(options.baseDir);
  return serialize(subject, async () => {
    const used = await countAdmissions(dir, now, subject);
    if (used >= configured) {
      log.warn(`Daily quota exhausted for ${subject}: ${used}/${configured} used (UTC day)`);
      return {
        allowed: false,
        subject,
        limit: configured,
        used,
        remaining: 0,
        resetsAt,
      };
    }
    await appendAdmission(dir, now, subject);
    return {
      allowed: true,
      subject,
      limit: configured,
      used: used + 1,
      remaining: Math.max(0, configured - used - 1),
      resetsAt,
    };
  });
}

/**
 * Seconds until the counter rolls over (always ≥ 1: both `Retry-After` and
 * `RateLimit-Reset` require a positive value, and a caller told to wait zero
 * seconds would retry immediately).
 */
export function secondsUntilReset(decision: QuotaDecision, now: number = Date.now()): number {
  return Math.max(1, Math.ceil((decision.resetsAt.getTime() - now) / 1000));
}

/**
 * Headers describing the quota state, so a caller can see the ceiling before
 * hitting it.
 *
 * `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset` follow the IETF
 * rate-limit header draft (the same names the M0 probe scanned for and found
 * absent on every response). Omitted when enforcement is off, because advertising
 * a limit that is not enforced would be worse than advertising none.
 */
export function quotaHeaders(decision: QuotaDecision): Record<string, string> {
  if (decision.limit === null) return {};
  return {
    'RateLimit-Limit': String(decision.limit),
    'RateLimit-Remaining': String(decision.remaining ?? 0),
    'RateLimit-Reset': String(secondsUntilReset(decision)),
  };
}
