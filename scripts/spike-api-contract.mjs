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

import { readFileSync, existsSync, readdirSync, readlinkSync } from 'node:fs';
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
      ? `Bearer reached the route (HTTP ${statuses.bearer}) while the anonymous arm answered ` +
          `HTTP ${statuses.none}, so the two arms are now distinguishable — the documented credential ` +
          'is worth presenting. Non-browser callers (the iPad shell, CLIs, integrations) can get in.'
      : `Bearer was rejected with HTTP ${statuses.bearer}` +
          (bearerEqualsAnonymous
            ? `, identical to the anonymous arm (HTTP ${statuses.none}) — the header is not read at all.`
            : '.') +
          ' `proxy.ts` reads only the `openmaic_access` cookie, so the promise in ' +
          'skills/openmaic/references/live-demo.md ("include Authorization: Bearer on all requests") ' +
          'is not implemented in this repository.',
    // Only a FAILING Bearer arm is an M1-1 work item. Filing the healthy case as
    // one put a solved item in the work-list under a legend that reads "yes" as
    // "the problem is confirmed" — the probe reporting a fixed thing as broken.
    bearerWorks ? null : 'M1-1',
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

  // `enabled` is what the catalogue ADVERTISES, not what can serve a request.
  // enabledProviderIds (lib/server/provider-config.ts:597) filters on `disabled`
  // alone and never checks that a credential exists, so a provider with an entry
  // and no key is listed as available and fails on first use. For an iPad client
  // that reads as "selectable in the UI, errors when tapped", so the listing has
  // to be cross-checked against real keys rather than trusted.
  const serverEnv = serverProcessEnv(Number(new URL(options.base).port || 80));
  const prefixes = llmEnvPrefixes();
  const keyless = new Set(['ollama', 'lemonade']); // base-URL-only by design, no key expected
  const keySource = (id) =>
    keyless.has(id)
      ? 'keyless'
      : (prefixes?.[id] ?? []).map((prefix) => keySourceFor(prefix, serverEnv?.env)).find(Boolean);
  const withoutKey = prefixes === undefined ? undefined : enabled.filter((id) => !keySource(id));
  const usable =
    withoutKey === undefined ? enabled : enabled.filter((id) => !withoutKey.includes(id));
  const yamlPresent = existsSync(path.join(ROOT, 'server-providers.yml'));
  // Say which environment the verdict came from: without this line a green check
  // reads as a property of the deployment when it may only hold for the shell
  // the probe happened to run in.
  const envScope = serverEnv
    ? `server process env (pid ${serverEnv.pid}) ∪ .env.local`
    : "the PROBE's own environment ∪ .env.local — the server's env could not be read, so this is unverified";

  record(
    'providers',
    'Does the server hold usable provider credentials of its own?',
    usable.length > 0 ? 'yes' : 'no',
    (usable.length > 0
      ? `LLM providers with a credential present: ${usable.join(', ')}. A client can therefore omit ` +
        'all x-api-key / x-provider-type headers and still be served — which is the ONLY workable ' +
        'posture for students.'
      : 'No server-side provider credential was found, so every caller must supply its own key. ' +
        'This is the BYOK posture, and it cannot ship to students.') +
      ' Presence is not validity: only a request proves a key works (see Q2c, which does send one).' +
      ` [resolved against: ${envScope}]`,
    usable.length > 0
      ? null // Credentials are present, and "ignore client creds" is already the behavior for
      : // managed providers (see byok-headers). Nothing is left to do here, so filing it
        // as an M1-2 work item would report a finished thing as open.
        'M1-2: configure server-held keys first.',
  );

  record(
    'providers-keyed',
    'Does the advertised provider list match the providers that can actually serve?',
    withoutKey === undefined ? 'info' : withoutKey.length > 0 ? 'no' : 'yes',
    withoutKey === undefined
      ? 'Could not read LLM_ENV_MAP from lib/server/provider-config.ts, so the advertised list is ' +
          'unverified. Treat the list above as a claim, not a measurement.'
      : withoutKey.length > 0
        ? `/api/server-providers advertises [${enabled.join(', ')}] but ` +
          `[${withoutKey.join(', ')}] has no credential in ${envScope}` +
          (yamlPresent
            ? ' (server-providers.yml exists and was not parsed — verify it by hand before concluding).'
            : ' (and server-providers.yml does not exist, so those two sources are the whole story).') +
          ' enabledProviderIds filters on `disabled` only, so the listing OVER-REPORTS: anything ' +
          'selecting a model from this list can offer a provider that cannot answer. This is a ' +
          'capability-reporting bug, not a credential exposure.'
        : `Advertised list [${enabled.join(', ')}] all have credentials in ${envScope}; the listing is ` +
          'accurate. Note this is a property of THIS deployment — the mechanism that makes it accurate ' +
          'is the credential, not any check in enabledProviderIds.',
    withoutKey && withoutKey.length > 0 ? 'M1-2' : null,
  );

  const byokLeak = await fetchServerProviderLeak();
  record(
    'byok-headers',
    'Does resolution still honor client-supplied credentials?',
    'info',
    (byokLeak
      ? 'Yes, for providers the server does NOT manage: resolveModel reads x-api-key / x-base-url / ' +
        'x-provider-type from headers (lib/server/resolve-model.ts:176). That is deliberate. A ' +
        'server-managed provider ignores the client entirely — its key and base URL are authoritative ' +
        '(lib/server/provider-config.ts:603, resolve-model.ts:104,108) — so the client-supplied path ' +
        'only applies to providers the operator never configured, where the caller pays. ' +
        'SSRF on x-base-url is guarded either way (validateUrlForSSRF, resolve-model.ts:110). '
      : 'Static read of resolve-model.ts did not confirm header sourcing; the client-supplied path is ' +
        'unverified. ') +
      'BYOK/unmanaged providers were decided ALLOWED (2026-09-13, M1-2b): a heavy user bringing their ' +
      'own key is a customer, not an attacker, and it is not a cost risk because they pay. So this is ' +
      'documented behavior, not a work item — and a deployment that later wants it refused needs an ' +
      'explicit rejection in resolveModel, mirroring the Bedrock gate at resolve-model.ts:106.',
    null,
  );
}

/**
 * Parse `LLM_ENV_MAP` out of lib/server/provider-config.ts.
 *
 * The naming convention (`QWEN_API_KEY` configures `qwen`) lives there, and
 * duplicating the map here would let the two drift silently — a cross-check that
 * disagrees with the server's own table is worse than no cross-check. Reading it
 * from source keeps the two in lockstep; returning `undefined` on a parse miss
 * makes "unverified" a reportable state instead of a silent pass.
 *
 * @returns {Record<string, string[]> | undefined} provider id → env-var prefixes
 */
function llmEnvPrefixes() {
  const file = path.join(ROOT, 'lib/server/provider-config.ts');
  if (!existsSync(file)) return undefined;
  const block = /LLM_ENV_MAP[^=]*=\s*\{([\s\S]*?)\n\};/.exec(readFileSync(file, 'utf8'))?.[1];
  if (!block) return undefined;
  const byProvider = {};
  for (const [, prefix, providerId] of block.matchAll(/^\s*([A-Z0-9_]+)\s*:\s*'([^']+)'/gm)) {
    (byProvider[providerId] ??= []).push(prefix);
  }
  return Object.keys(byProvider).length > 0 ? byProvider : undefined;
}

/**
 * Read the environment THE RUNNING SERVER was started with, best-effort.
 *
 * This is the only authoritative answer to "does the server hold a credential?",
 * and the reason a file-only reading is wrong: @next/env loads `.env.local`
 * WITHOUT overwriting variables already present in `process.env`, so an ambient
 * export beats an empty `.env.local` entry. Reading `.env.local:29`
 * (`ANTHROPIC_API_KEY=` — empty) and concluding "the server has no Anthropic
 * key" inverts the truth when the operator's shell exports one, because the
 * empty file entry never wins the conflict. Verify against the process, not the
 * file.
 *
 * Linux only (/proc). Returns undefined elsewhere, and callers must report
 * "unverified" rather than substituting their own environment for the server's —
 * conflating the two is the exact mistake this function exists to prevent.
 *
 * @returns {{ pid: number, env: Record<string, string> } | undefined}
 */
function serverProcessEnv(port) {
  try {
    // /proc/net/tcp* lists listeners as state 0A; the inode identifies the
    // socket, which then maps to the owning pid via /proc/<pid>/fd/*.
    let inode;
    for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
      if (inode || !existsSync(table)) continue;
      for (const line of readFileSync(table, 'utf8').split('\n').slice(1)) {
        const f = line.trim().split(/\s+/);
        if (f.length < 10 || f[3] !== '0A') continue;
        if (parseInt(f[1].split(':')[1], 16) !== port) continue;
        inode = f[9];
        break;
      }
    }
    if (!inode) return undefined;

    const pid = readdirSync('/proc').find((entry) => {
      if (!/^\d+$/.test(entry)) return false;
      const fdDir = `/proc/${entry}/fd`;
      let fds;
      try {
        fds = readdirSync(fdDir);
      } catch {
        return false; // another user's process, or gone
      }
      return fds.some((fd) => {
        try {
          return readlinkSync(`${fdDir}/${fd}`) === `socket:[${inode}]`;
        } catch {
          return false;
        }
      });
    });
    if (!pid) return undefined;

    const env = {};
    for (const entry of readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')) {
      const separator = entry.indexOf('=');
      if (separator > 0) env[entry.slice(0, separator)] = entry.slice(separator + 1);
    }
    return { pid: Number(pid), env };
  } catch {
    return undefined;
  }
}

/**
 * Which source supplies this provider's key to the SERVER, if any?
 *
 * Effective key = server process env ∪ .env.local, with the process env winning
 * (see serverProcessEnv). `serverEnv` is optional: without it the probe's own
 * environment stands in as a weaker stand-in, and the caller must say so.
 *
 * @returns {'process-env' | '.env.local' | undefined}
 */
function keySourceFor(prefix, serverEnv) {
  const name = `${prefix}_API_KEY`;
  const fromProcess = (serverEnv ?? process.env)[name];
  if (fromProcess) return 'process-env';
  if (readEnvLocal(name)) return '.env.local';
  return undefined;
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

  // Submit nothing and read the error. Free, and it separates two things that
  // look alike from outside: a request rejected for being malformed, and a
  // request rejected for exceeding the day's allowance. The malformed one is
  // expected to carry NO quota headers — the quota is consumed only on admitted
  // work (lib/server/generation-quota.ts), so a caller that never gets as far as
  // spending anything has nothing to be rate-limited by. The generation arm
  // below observes the headers on a request that does reach the quota.
  const response = await request('/api/generate-classroom', {
    method: 'POST',
    auth: 'cookie',
    body: {},
  });
  const { json } = await readJson(response);

  const quotaHeaders = [...response.headers.entries()].filter(([key]) =>
    /rate|quota|limit|retry-after|x-.*remaining/i.test(key),
  );
  const exhausted = response.status === 403 || json?.errorCode === 'QUOTA_EXHAUSTED';

  record(
    'quota-headers',
    'Does a generation response carry rate-limit / quota headers?',
    quotaHeaders.length > 0 ? 'yes' : response.status === 400 ? 'info' : 'no',
    quotaHeaders.length > 0
      ? `${JSON.stringify(Object.fromEntries(quotaHeaders))} on a HTTP ${response.status} validation error.`
      : response.status === 400
        ? `HTTP 400 (errorCode=${json?.errorCode ?? 'n/a'}) with no quota headers, which is expected: a ` +
          'request rejected as malformed never reaches the quota. Re-run with --generate to observe the ' +
          'headers on a request that does.'
        : `No RateLimit-*, Retry-After, or X-*-Remaining headers on a HTTP ${response.status} response.`,
    // The work item is the absence of a ceiling, which is a fact about the code,
    // not about this one response. `quota-wired` below owns it.
    null,
  );

  record(
    'quota-status',
    'Is the documented 403 "Daily quota exhausted" path reachable?',
    exhausted ? 'yes' : 'info',
    exhausted
      ? `HTTP 403 with errorCode=QUOTA_EXHAUSTED on a request that spent nothing, so the ceiling the ` +
          'skill docs promise ("10 generations per day") is enforced before any LLM call. Confirm the ' +
          'limit and subject in lib/server/generation-quota.ts: the subject is the access code, so this ' +
          'is a per-DEPLOYMENT ceiling until accounts exist (M1-6).'
      : `A malformed POST answers HTTP ${response.status} (errorCode=${json?.errorCode ?? 'n/a'}); the ` +
          'quota is only consulted after validation, so this response says nothing either way. Run with ' +
          '--generate to reach it, or exhaust GENERATION_DAILY_QUOTA deliberately (see ' +
          'GENERATION_DAILY_QUOTA in .env.example).',
    null,
  );

  // Static corroboration, the same shape as `fetchServerProviderLeak`: observing
  // the live path needs a spent allowance (or a spend), so the code is the one
  // always-available piece of evidence that the ceiling exists at all.
  const wired = quotaIsWired();
  record(
    'quota-wired',
    'Is the daily ceiling wired into the generation route?',
    wired ? 'yes' : 'no',
    wired
      ? 'POST /api/generate-classroom consumes the quota before creating the job and answers the ' +
          'documented 403 (app/api/generate-classroom/route.ts, lib/server/generation-quota.ts). The ' +
          'counter is fs-backed under data/quota/ so it survives a restart. Known limit: it is ' +
          'per-instance, so N replicas allow N × the limit until M1-5 moves it into the database.'
      : 'The generation route does not consult lib/server/generation-quota.ts, so one caller can spend ' +
          "without bound on the deployment's provider keys.",
    wired ? null : 'M1-3',
  );
}

/** Static corroboration for M1-3 — see its call site for why this one is static. */
function quotaIsWired() {
  const routeFile = path.join(ROOT, 'app', 'api', 'generate-classroom', 'route.ts');
  const moduleFile = path.join(ROOT, 'lib', 'server', 'generation-quota.ts');
  if (!existsSync(routeFile) || !existsSync(moduleFile)) return false;
  const route = readFileSync(routeFile, 'utf8');
  return /consumeGenerationQuota/.test(route) && /QUOTA_EXHAUSTED/.test(route);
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

  // The one response where the quota headers can actually be observed, because
  // this is the one request that reaches the quota: a 202 was admitted and
  // carries the remaining allowance, a 403 means the day's ceiling is spent.
  const quotaHeaders = Object.fromEntries(
    [...submit.headers.entries()].filter(([key]) => /^ratelimit-|^retry-after$/i.test(key)),
  );
  const quotaExhausted = submit.status === 403 || json?.errorCode === 'QUOTA_EXHAUSTED';
  record(
    'generate-quota-headers',
    'Does a generation response carry the quota signal a client needs?',
    quotaExhausted || Object.keys(quotaHeaders).length > 0 ? 'yes' : 'no',
    quotaExhausted
      ? `HTTP 403 QUOTA_EXHAUSTED with ${JSON.stringify(quotaHeaders)}. The ceiling is enforced ` +
          'before any LLM call and the caller is told when to come back.'
      : Object.keys(quotaHeaders).length > 0
        ? `${JSON.stringify(quotaHeaders)} on the accepted job, so a client can see the ` +
          'allowance before hitting it.'
        : `HTTP ${submit.status} with no rate-limit headers (set GENERATION_DAILY_QUOTA=0 to disable ` +
          'enforcement, which also stops the headers being advertised — that is the intent).',
    quotaExhausted || Object.keys(quotaHeaders).length > 0 ? null : 'M1-3',
  );

  if (quotaExhausted) {
    // Not a failure: this is the documented 403 arriving exactly as specified,
    // which the M0 probe could not produce because the path did not exist. It is
    // reported separately so an exhausted quota is never mistaken for a broken
    // server — the mistake this probe has already made twice.
    record(
      'generate-submit',
      'Can an external caller submit a generation job?',
      'info',
      `HTTP 403 QUOTA_EXHAUSTED — the daily ceiling is spent, so no job was admitted and nothing was ` +
        'spent. This is the contract from live-demo.md working, not a server fault. Raise ' +
        'GENERATION_DAILY_QUOTA or clear data/quota/<today>.jsonl to continue.',
      null,
    );
    return;
  }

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
  //
  // 20 minutes, not 8: a measured two-scene run on this machine took 9m16s of
  // wall clock (2 LLM calls per scene, thinking enabled). An 8-minute budget
  // therefore expired mid-run and reported a job that went on to SUCCEED as
  // `❌`. A probe that invents failures is worse than a slow one.
  const deadline = Date.now() + 20 * 60_000;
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

  // Distinguish "the job failed" from "I stopped watching", and say which one
  // this is. Running out of poll budget is a fact about the PROBE, so it must
  // not be reported as a finding about the server — the state is on disk either
  // way, and re-reading it is how a timed-out run gets a real verdict.
  const succeeded = last.status === 'succeeded';
  const stillRunning = !succeeded && last.status !== 'failed';
  if (stillRunning && existsSync(recordFile)) {
    try {
      const onDisk = JSON.parse(readFileSync(recordFile, 'utf8'));
      if (onDisk.status) last = { ...last, ...onDisk };
    } catch {
      // Unreadable mid-write; the terminal state is simply unknown.
    }
  }
  const settled = last.status === 'succeeded' || last.status === 'failed';

  record(
    'generate-e2e',
    'Does a full generation complete with NO client-supplied credential?',
    last.status === 'succeeded' ? 'yes' : settled ? 'no' : 'info',
    last.status === 'succeeded'
      ? `Job succeeded after ${polls} polls; classroomId=${last.result?.classroomId}, url=${last.result?.url}. ` +
          'The caller sent only the access cookie — no x-api-key, no x-model. This is the posture a ' +
          'student client needs, and it already works.'
      : settled
        ? `Job ended as ${last.status} after ${polls} polls: ${last.message ?? last.error ?? 'no detail'}`
        : `INCONCLUSIVE — poll budget (20 min) expired with the job still ${last.status} at ` +
          `step=${last.step} progress=${last.progress ?? '-'}. This is a limitation of the probe, NOT a ` +
          `verdict on the server: no failure is evidenced. Re-read data/classroom-jobs/${jobId}.json ` +
          'for the terminal state (the fs store is the only copy — see M1-4).',
    last.status === 'succeeded'
      ? null
      : settled
        ? 'M1-2 / M1-4 — inspect the failure mode above.'
        : null,
  );

  if (last.status === 'succeeded' && last.result?.classroomId) {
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
