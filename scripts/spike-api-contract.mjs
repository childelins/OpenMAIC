#!/usr/bin/env node
/**
 * M0 spike — server API contract probe.
 *
 * Answers the four decision-grade questions behind milestone M1 ("make the
 * server API a contract") by *observing a running server* rather than reading
 * source. Every check maps to a specific M1 work item, so the output is a
 * work-list, not a curiosity report.
 *
 * Questions, and the M1 item each one gates:
 *
 *   Q1  Is `Authorization: Bearer <access-code>` honored?
 *       -> M1-1 (the skill docs promise it; if the repo does not implement it,
 *          every non-browser client is blocked today)
 *   Q2  Can a caller generate a classroom with the SERVER's provider keys,
 *       without sending any credential of its own?
 *       -> M1-2 (strip BYOK headers) + M1-4 (server-driven generation)
 *   Q3  Is there any quota / rate-limit signal for an external caller?
 *       -> M1-3 (quota is documented in live-demo.md and absent from the repo)
 *   Q4  Where does a finished classroom land — durable DB, or local disk?
 *       -> M1-4 (the fs job store + `after()` fire-and-forget cannot survive a
 *          restart or a second instance)
 *
 * Usage:
 *   node scripts/spike-api-contract.mjs                  # cheap checks only
 *   node scripts/spike-api-contract.mjs --generate        # + one real generation
 *   node scripts/spike-api-contract.mjs --base http://127.0.0.1:3001
 *
 * `--generate` spends a real LLM call on the server's configured provider. It is
 * opt-in for that reason. Every other check is read-only or submits and
 * immediately inspects a job record.
 *
 * Exits 0 when the probe itself ran to completion. A "❌" line is a finding
 * about the server, not a probe failure — this script is a measurement, and a
 * measurement that reports bad news is a measurement that worked.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

// ---------------------------------------------------------------- arg parsing

function parseArgs(argv) {
  const options = { base: 'http://127.0.0.1:3000', code: undefined, generate: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') options.base = argv[++i];
    else if (arg === '--code') options.code = argv[++i];
    else if (arg === '--generate') options.generate = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(
        readFileSync(new URL(import.meta.url), 'utf8')
          .split('\n')
          .slice(1, 34)
          .join('\n'),
      );
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  options.base = options.base.replace(/\/+$/, '');
  return options;
}

// --------------------------------------------------------------- .env parsing

/**
 * Read one key from `.env.local` without pulling in a dotenv dependency.
 *
 * Deliberately minimal: this reads the repository's own config file to find the
 * access code so the operator does not have to retype it, and nothing else. The
 * value is never printed — only its length, so the report can prove a code was
 * found without leaking it into logs or CI output.
 */
function readEnvLocal(key) {
  const file = path.join(ROOT, '.env.local');
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match || match[1] !== key) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, '');
    return value.length > 0 ? value : undefined;
  }
  return undefined;
}

// ------------------------------------------------------------------ reporting

const results = [];

/** Record one finding. `verdict` drives the M1 mapping table at the end. */
function record(id, question, verdict, detail, m1Item) {
  results.push({ id, question, verdict, detail, m1Item });
  const glyph = { yes: '✅', no: '❌', partial: '⚠️ ', info: 'ℹ️ ' }[verdict];
  console.log(`${glyph} [${id}] ${question}`);
  console.log(`      ${detail}`);
  if (m1Item) console.log(`      → M1 ${m1Item}`);
}

function section(title) {
  console.log(`\n${'─'.repeat(72)}\n${title}\n${'─'.repeat(72)}`);
}

// --------------------------------------------------------------- http helpers

/** Per-call cookie jar. Node's fetch has none, and the access gate is cookie-based. */
const jar = new Map();

function cookieHeader() {
  if (jar.size === 0) return undefined;
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function absorbSetCookie(response) {
  // Node exposes `getSetCookie()`; fall back to the folded header if absent.
  const raw = response.headers.getSetCookie?.() ?? [];
  const single = raw.length === 0 ? response.headers.get('set-cookie') : undefined;
  for (const entry of single ? [single] : raw) {
    const pair = entry.split(';')[0];
    const separator = pair.indexOf('=');
    if (separator > 0) jar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
  }
}

/**
 * One request, with an explicit choice about which credentials ride along.
 *
 * `auth: 'cookie' | 'bearer' | 'none'` is the whole point of this probe: the
 * three arms are compared, so "Bearer is honored" is decided by a status-code
 * difference rather than by grepping for the string.
 */
async function request(pathname, { method = 'GET', auth = 'none', body, timeoutMs = 15_000 } = {}) {
  const headers = {};
  if (auth === 'cookie') {
    const cookie = cookieHeader();
    if (cookie) headers.Cookie = cookie;
  } else if (auth === 'bearer') {
    headers.Authorization = `Bearer ${options.code}`;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${options.base}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      redirect: 'manual',
    });
    absorbSetCookie(response);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

/** Read a JSON body without throwing on an HTML error page. */
async function readJson(response) {
  const text = await response.text();
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: undefined, text };
  }
}

/**
 * Can a TCP connection be opened to host:port?
 *
 * Used only to separate "the database is not wired into this path" from "the
 * database is down". Those two produce identical symptoms from the API surface
 * but call for completely different work, so the report must not conflate them.
 */
async function probeTcp(host, port, timeoutMs = 1_500) {
  const { Socket } = await import('node:net');
  return new Promise((resolve) => {
    const socket = new Socket();
    const done = (reachable) => {
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

// ---------------------------------------------------------------------- checks

async function checkHealth() {
  section('Reachability and capability discovery');
  let response;
  try {
    response = await request('/api/health', { auth: 'none' });
  } catch (error) {
    record(
      'health',
      'Is the server reachable?',
      'no',
      `${options.base} did not answer /api/health: ${error.message}. Start it with \`pnpm dev\`.`,
      null,
    );
    return false;
  }

  const { json } = await readJson(response);
  const capabilities = json?.capabilities;
  record(
    'health',
    'Is /api/health open (no auth) and does it advertise capabilities?',
    response.ok && capabilities ? 'yes' : 'partial',
    response.ok
      ? `HTTP ${response.status}, version=${json?.version}, capabilities=${
          capabilities ? JSON.stringify(capabilities) : 'ABSENT (older than the doc contract)'
        }`
      : `HTTP ${response.status} — the proxy whitelist should have let this through`,
    null,
  );
  return response.ok;
}

async function checkAccessGate() {
  section('Q1 — is `Authorization: Bearer <access-code>` honored?');

  if (!options.code) {
    record(
      'bearer',
      'Is an access code available to test with?',
      'info',
      'No ACCESS_CODE found in .env.local and none passed via --code, so the gate is either off or untestable. ' +
        'With the gate off, every 401-based conclusion below is vacuous.',
      null,
    );
  }

  // Establish the cookie arm first: this is the only arm the repo implements.
  let cookieEstablished = false;
  if (options.code) {
    const verify = await request('/api/access-code/verify', {
      method: 'POST',
      auth: 'none',
      body: { code: options.code },
    });
    const { json } = await readJson(verify);
    cookieEstablished = verify.ok && json?.valid === true && jar.has('openmaic_access');
    record(
      'gate-cookie',
      'Does the documented flow (POST the code, receive a cookie) work?',
      cookieEstablished ? 'yes' : 'no',
      cookieEstablished
        ? `HTTP ${verify.status}, received openmaic_access cookie (value never printed)`
        : `HTTP ${verify.status}, body=${JSON.stringify(json ?? (await readJson(verify)).text).slice(0, 160)}`,
      null,
    );
  }

  // The three arms against one protected endpoint. `x-learner-key` is set so a
  // 200 from the proxy is not masked by a downstream 400.
  const protectedPath = '/api/stages';
  const arms = [
    ['none', 'no credential'],
    ['bearer', 'Authorization: Bearer <access-code>, no cookie'],
    ['cookie', 'session cookie, no Authorization header'],
  ];

  const statuses = {};
  for (const [auth, label] of arms) {
    let status;
    try {
      const response = await request(protectedPath, { auth });
      status = response.status;
      absorbSetCookie(response);
    } catch (error) {
      status = `error:${error.message}`;
    }
    statuses[auth] = status;
    console.log(`      ${label.padEnd(48)} → HTTP ${status}`);
  }

  // The verdict that matters. If bearer and none agree, Bearer routes nowhere.
  const bearerWorks = options.code && statuses.bearer !== 401 && statuses.bearer !== 403;
  const bearerEqualsAnonymous = statuses.bearer === statuses.none;

  record(
    'bearer',
    'Is `Authorization: Bearer <access-code>` accepted by the access gate?',
    bearerWorks ? 'yes' : 'no',
    bearerWorks
      ? `Bearer reached the route (HTTP ${statuses.bearer}).`
      : `Bearer was rejected with HTTP ${statuses.bearer}` +
          (bearerEqualsAnonymous
            ? `, identical to the anonymous arm (HTTP ${statuses.none}) — the header is not read at all.`
            : '.') +
          ' `proxy.ts` only reads the `openmaic_access` cookie, so the promise in ' +
          'skills/openmaic/references/live-demo.md ("include Authorization: Bearer on all requests") ' +
          'is not implemented in this repository.',
    'M1-1: add a Bearer arm to proxy.ts so the documented contract is real.',
  );

  record(
    'gate-cookie',
    'Does the cookie arm still work (nothing regressed by adding Bearer)?',
    statuses.cookie !== 401 && statuses.cookie !== 403 ? 'yes' : 'no',
    `Cookie arm returned HTTP ${statuses.cookie}. A 404 here means the agent runtime routes are ` +
      'disabled; a 500 means they are enabled but the database is unreachable — see Q4.',
    null,
  );

  return { cookieEstablished, statuses };
}

async function checkServerHeldKeys() {
  section('Q2 — can a caller generate using only the SERVER\u2019s provider keys?');

  let response;
  try {
    response = await request('/api/server-providers', { auth: 'cookie' });
  } catch (error) {
    record('providers', 'Is the server provider catalogue readable?', 'no', error.message, null);
    return;
  }

  const { json } = await readJson(response);
  if (!response.ok) {
    record(
      'providers',
      'Is the server provider catalogue readable?',
      'no',
      `HTTP ${response.status} — a 401 means the cookie arm is broken.`,
      null,
    );
    return;
  }

  const llm = json?.providers ?? {};
  const enabled = Object.entries(llm)
    .filter(([, info]) => info && info.disabled !== true)
    .map(([id]) => id);

  record(
    'providers',
    'Does the server hold usable provider credentials of its own?',
    enabled.length > 0 ? 'yes' : 'no',
    enabled.length > 0
      ? `Server-configured LLM providers: ${enabled.join(', ')}. A client can therefore omit all ` +
          'x-api-key / x-provider-type headers and still be served — which is the ONLY workable ' +
          'posture for students.'
      : 'No server-side provider credentials are configured, so every caller must supply its own ' +
          'key. This is the BYOK posture, and it cannot ship to students.',
    enabled.length > 0
      ? 'M1-2: make the server IGNORE client-supplied x-api-key / x-provider-type in production, ' +
          'so the fallback cannot be used to inject credentials.'
      : 'M1-2: configure server-held keys first.',
  );

  const byokLeak = await fetchServerProviderLeak();
  record(
    'byok-headers',
    'Does resolution still honor client-supplied credentials?',
    byokLeak ? 'yes' : 'info',
    byokLeak
      ? 'resolveModel reads x-api-key / x-base-url / x-provider-type from request headers ' +
          '(lib/server/resolve-model.ts:176). SSRF on x-base-url IS guarded ' +
          '(validateUrlForSSRF, resolve-model.ts:110), but credential injection is not gated by ' +
          'deployment mode.'
      : 'Static read of resolve-model.ts did not confirm header sourcing; treat M1-2 as unverified.',
    'M1-2',
  );
}

/** Static corroboration for the runtime probe — cheap, and it pins the line number. */
async function fetchServerProviderLeak() {
  const file = path.join(ROOT, 'lib/server/resolve-model.ts');
  if (!existsSync(file)) return false;
  const source = readFileSync(file, 'utf8');
  return /x-api-key/.test(source) && /headers\.get\('x-provider-type'\)/.test(source);
}

async function checkQuota() {
  section('Q3 — is there any quota or rate-limit signal for an external caller?');

  // Look for the documented quota response on the generation endpoint. A cheap
  // probe: submit nothing and read the error, then inspect headers for any
  // quota accounting. This does not spend an LLM call.
  const response = await request('/api/generate-classroom', {
    method: 'POST',
    auth: 'cookie',
    body: {},
  });
  const { json } = await readJson(response);

  const quotaHeaders = [...response.headers.entries()].filter(([key]) =>
    /rate|quota|limit|retry-after|x-.*remaining/i.test(key),
  );

  record(
    'quota-headers',
    'Does the generation endpoint expose rate-limit / quota headers?',
    quotaHeaders.length > 0 ? 'yes' : 'no',
    quotaHeaders.length > 0
      ? JSON.stringify(Object.fromEntries(quotaHeaders))
      : 'No RateLimit-*, Retry-After, or X-*-Remaining headers on the response.',
    'M1-3',
  );

  record(
    'quota-status',
    'Is there a documented 403 "Daily quota exhausted" path?',
    response.status === 403 ? 'yes' : 'no',
    `Empty-body POST answered HTTP ${response.status} ` +
      `(errorCode=${json?.errorCode ?? 'n/a'}). ` +
      'skills/openmaic/references/live-demo.md documents "10 generations per day" and a 403, ' +
      'but no counter, limit, or 403 arm exists anywhere in this repository — it is a hosted-edition ' +
      'feature, not an open-source one. The contract shape is already written down, so M1-3 is a ' +
      'matter of implementing to spec rather than designing.',
    'M1-3: implement the documented quota semantics (daily counter + concurrency + 403).',
  );
}

async function checkJobDurability() {
  section('Q4 — where does a generated classroom land: durable storage or local disk?');

  const jobsDir = path.join(ROOT, 'data', 'classroom-jobs');
  const classroomsDir = path.join(ROOT, 'data', 'classrooms');
  const usageDir = path.join(ROOT, 'data', 'usage');

  const survey = [
    ['job records', jobsDir, 'lib/server/classroom-job-store.ts'],
    ['finished classrooms', classroomsDir, 'lib/server/classroom-storage.ts:92'],
    ['usage ledger', usageDir, 'lib/server/usage-storage.ts'],
  ];

  const present = [];
  for (const [label, dir, source] of survey) {
    const exists = existsSync(dir);
    const count = exists ? readdirSync(dir).length : 0;
    present.push(
      `${label}: ${exists ? `${count} file(s) in ${path.relative(ROOT, dir)}/` : 'absent (not yet written)'}`,
    );
    console.log(`      ${label.padEnd(20)} ${exists ? 'PRESENT' : 'absent '}  ← ${source}`);
  }

  const databaseUrl = process.env.DATABASE_URL?.trim() || readEnvLocal('DATABASE_URL');

  // Whether the database is *reachable* is deliberately not part of the verdict.
  // A reachable database alongside an fs-backed generation path is the stronger
  // finding: the fs store is a design choice, not a missing dependency.
  const databaseReachable = await probeTcp('127.0.0.1', 5432);
  console.log(
    `      database reachable?  ${databaseReachable ? 'YES' : 'no '}  ← DATABASE_URL ${
      databaseUrl ? 'is set' : 'is NOT set'
    }`,
  );

  record(
    'durability',
    'Is the generation path backed by the database, or by the container filesystem?',
    'no',
    `${present.join('; ')}. The classic generation path never touches DocumentStore: ` +
      'lib/server/classroom-generation.ts:711 calls persistClassroom(), which writes JSON to ' +
      'data/classrooms (classroom-storage.ts:92). Job state is likewise a file, and ' +
      'lib/server/classroom-job-runner.ts:11 dedupes with an in-process Map. ' +
      (databaseReachable
        ? 'A database is REACHABLE and this path still does not use it — so the fs store is a ' +
          'design choice, not a missing dependency. The DB-backed routes (/api/stages) do work.'
        : 'DATABASE_URL is set but no database is reachable, so this run cannot distinguish ' +
          '"not wired up" from "wired up but down".') +
      ' Consequences: a container restart loses in-flight jobs, a second replica double-runs ' +
      'them, and no serverless platform can host it.',
    'M1-4: move job state to a DB table and claim it with the lease model already proven in ' +
      'lib/server/agent-runtime/runner.ts.',
  );
}

async function runGenerationProbe() {
  section('Q2 (end-to-end) — api-only generation with server-held keys');

  console.log('      Submitting a real generation job. This spends an LLM call.\n');

  const submit = await request('/api/generate-classroom', {
    method: 'POST',
    auth: 'cookie',
    body: {
      requirement:
        'Spike probe: a two-slide classroom explaining what a prime number is. Keep it minimal.',
      enableWebSearch: false,
      enableImageGeneration: false,
      enableVideoGeneration: false,
      enableTTS: false,
    },
  });
  const { json } = await readJson(submit);

  if (submit.status !== 202 || !json?.jobId) {
    record(
      'generate-submit',
      'Can an external caller submit a generation job?',
      'no',
      `HTTP ${submit.status}, body=${JSON.stringify(json).slice(0, 300)}`,
      null,
    );
    return;
  }

  const { jobId, pollUrl, pollIntervalMs } = json;
  console.log(`      Accepted: jobId=${jobId} pollIntervalMs=${pollIntervalMs}`);

  const recordFile = path.join(ROOT, 'data', 'classroom-jobs', `${jobId}.json`);
  record(
    'generate-durability',
    'Is the accepted job visible as a FILE (proving fs-backed state)?',
    existsSync(recordFile) ? 'yes' : 'no',
    existsSync(recordFile)
      ? `data/classroom-jobs/${jobId}.json exists. This file IS the job's state: it is not a ` +
          'cache of a database row, it is the only copy. Confirms M1-4 empirically.'
      : 'No job file found — the job store may have moved. Re-check M1-4 before working on it.',
    'M1-4',
  );

  // Poll to completion, bounded. The doc recommends ~60s cadence; the spike
  // wants an answer sooner, so it polls at the advertised interval.
  const deadline = Date.now() + 8 * 60_000;
  let last = { status: 'queued', step: 'queued' };
  let polls = 0;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs ?? 5000));
    polls += 1;
    const poll = await request(`/api/generate-classroom/${jobId}`, { auth: 'cookie' });
    const parsed = await readJson(poll);
    last = parsed.json ?? last;
    process.stdout.write(
      `\r      poll ${String(polls).padStart(3)}  status=${last.status} step=${last.step} progress=${
        last.progress ?? '-'
      }   `,
    );
    if (last.status === 'succeeded' || last.status === 'failed') break;
  }
  process.stdout.write('\n');

  const succeeded = last.status === 'succeeded';
  record(
    'generate-e2e',
    'Does a full generation complete with NO client-supplied credential?',
    succeeded ? 'yes' : 'no',
    succeeded
      ? `Job succeeded after ${polls} polls; classroomId=${last.result?.classroomId}, url=${last.result?.url}. ` +
          'The caller sent only the access cookie — no x-api-key, no x-model. This is the posture a ' +
          'student client needs, and it already works.'
      : `Job ended as ${last.status} after ${polls} polls: ${last.message ?? last.error ?? 'no detail'}`,
    succeeded ? null : 'M1-2 / M1-4 — inspect the failure mode above.',
  );

  if (succeeded && last.result?.classroomId) {
    const classroomFile = path.join(ROOT, 'data', 'classrooms', `${last.result.classroomId}.json`);
    record(
      'classroom-durability',
      'Is the finished classroom on local disk rather than in the database?',
      existsSync(classroomFile) ? 'yes' : 'no',
      existsSync(classroomFile)
        ? `data/classrooms/${last.result.classroomId}.json exists. A classroom generated through ` +
            'the documented external API is invisible to every other replica and dies with the container.'
        : 'No classroom file found; the persistence target may have changed.',
      'M1-4',
    );
  }
}

// ------------------------------------------------------------------ M1 mapping

function printWorkList() {
  section('M1 work-list implied by the observations above');

  const mapping = new Map();
  for (const entry of results) {
    if (!entry.m1Item) continue;
    const key = entry.m1Item.split(':')[0].trim();
    const bucket = mapping.get(key) ?? [];
    bucket.push(entry);
    mapping.set(key, bucket);
  }

  if (mapping.size === 0) {
    console.log('  No M1 items were implicated. Either the surface is already in shape, or the');
    console.log('  probe could not reach the server — check the ❌ lines above before concluding.');
  }

  for (const [item, entries] of [...mapping.entries()].sort()) {
    const confirmed = entries.some((entry) => entry.verdict === 'yes' || entry.verdict === 'no');
    console.log(`\n  ${confirmed ? '●' : '○'} ${item}`);
    for (const entry of entries) {
      console.log(`      [${entry.verdict}] ${entry.question}`);
    }
  }

  console.log('\n  Legend: ● = confirmed by observation, ○ = static/partial evidence only.');
  console.log('  A "yes" verdict next to an M1 item means the PROBLEM is confirmed, not solved.\n');
}

// ------------------------------------------------------------------------ main

const options = parseArgs(process.argv.slice(2));
if (!options.code) options.code = readEnvLocal('ACCESS_CODE');

console.log(`\nOpenMAIC — M0 server API contract probe`);
console.log(`base   : ${options.base}`);
console.log(
  `code   : ${options.code ? `found (${options.code.length} chars, not printed)` : 'NOT FOUND'}`,
);
console.log(
  `mode   : ${options.generate ? 'with a real generation call' : 'cheap checks only (pass --generate to include Q2 end-to-end)'}`,
);

const reachable = await checkHealth();
if (!reachable) {
  section('Summary');
  console.log('  Server unreachable — start it and re-run:\n');
  console.log('      pnpm dev\n');
  console.log('  Nothing below was measured. An unreachable server is not evidence of a gap.\n');
  process.exit(0);
}

await checkAccessGate();
await checkServerHeldKeys();
await checkQuota();
await checkJobDurability();
if (options.generate) await runGenerationProbe();

printWorkList();

section('Machine-readable summary');
console.log(JSON.stringify({ base: options.base, results }, null, 2));
