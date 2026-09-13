/**
 * The request gate: the Pro workbench's server-side fence and the optional
 * access-code wall.
 *
 * Next 16 replaced the `middleware` file convention with `proxy`, and with it
 * the Edge-only execution model: a proxy always runs on the Node.js runtime.
 * That is what lets the workbench gate be decided in one place here - the
 * build-time public flag AND the server-only runtime/database check are both
 * readable in this process.
 *
 * The `middleware` name still works but is deprecated, and it kept the old
 * split: Edge middleware cannot see `DATABASE_URL`, so it could only enforce
 * the public flag and had to leave the complete runtime check to the Node-hosted
 * routes.
 */
import { NextRequest, NextResponse } from 'next/server';

import { isAgentRuntimeConfigured, isProWorkbenchEnabled } from '@/lib/config/feature-flags';

/** Convert string to Uint8Array */
function encode(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

/** Convert ArrayBuffer to hex string */
function bufToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Verify an HMAC-signed token with Web Crypto (available in the Node.js runtime, and portable if this file ever runs on Edge) */
async function verifyToken(token: string, accessCode: string): Promise<boolean> {
  const dotIndex = token.indexOf('.');
  if (dotIndex === -1) return false;

  const timestamp = token.substring(0, dotIndex);
  const signature = token.substring(dotIndex + 1);

  const keyData = encode(accessCode);
  const key = await crypto.subtle.importKey(
    'raw',
    keyData.buffer as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const data = encode(timestamp);
  const expected = bufToHex(await crypto.subtle.sign('HMAC', key, data.buffer as ArrayBuffer));

  // Constant-length comparison (not truly constant-time in JS, but sufficient here)
  if (signature.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < signature.length; i++) {
    mismatch |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return mismatch === 0;
}

/** SHA-256 digest as hex, used to compare secrets over a fixed-length value. */
async function digest(value: string): Promise<string> {
  return bufToHex(await crypto.subtle.digest('SHA-256', encode(value).buffer as ArrayBuffer));
}

/**
 * Compare a presented access code with the configured one without revealing how
 * much of a guess was right.
 *
 * Both sides are digested first so the XOR loop runs over a fixed-length value.
 * Comparing the raw strings would leak the code's length, and an early-exit
 * `===` would leak how many leading characters matched — an oracle an attacker
 * walks one character at a time.
 */
async function secretMatches(presented: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(presented), digest(expected)]);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

/** The `Bearer <token>` credential, or undefined when absent or malformed. */
function readBearer(header: string | null): string | undefined {
  // RFC 6750: the scheme is case-insensitive. Spaces/tabs only — `\s` would
  // also accept a newline, which is a header-injection shape no client sends.
  const match = /^Bearer[ \t]+(\S.*)$/i.exec(header?.trim() ?? '');
  return match ? match[1].trim() || undefined : undefined;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Return an actual server-side 404 when either half of the workbench is off.
  // Both halves are readable here: the public flag is inlined at build time and
  // the server-only half (runtime flag plus a non-empty DATABASE_URL) is plain
  // environment access in the Node.js runtime this file runs on.
  const workbenchEnabled = isProWorkbenchEnabled() && isAgentRuntimeConfigured();
  if (!workbenchEnabled && (pathname === '/workbench' || pathname.startsWith('/workbench/'))) {
    return new NextResponse('Not found', { status: 404 });
  }

  const accessCode = process.env.ACCESS_CODE;
  if (!accessCode) {
    return NextResponse.next();
  }

  // Whitelist: access-code endpoints, health check
  if (pathname.startsWith('/api/access-code/') || pathname === '/api/health') {
    return NextResponse.next();
  }

  // Cookie arm first: browsers hold this cookie, so it is the hot path.
  const cookie = request.cookies.get('openmaic_access');
  if (cookie?.value && (await verifyToken(cookie.value, accessCode))) {
    return NextResponse.next();
  }

  // Bearer arm: the contract live-demo.md states outright — "Include header
  // `Authorization: Bearer <access-code>` on all API requests". A non-browser
  // caller (the iPad shell, a CLI, a third-party integration) has no cookie jar,
  // so without this arm every one of them is rejected exactly like an anonymous
  // request. That was M0's measurement: the Bearer and anonymous arms returned
  // 401 byte for byte, because the header was never read.
  const bearer = readBearer(request.headers.get('authorization'));
  if (bearer && (await secretMatches(bearer, accessCode))) {
    return NextResponse.next();
  }

  // API requests with neither credential → 401
  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { success: false, errorCode: 'INVALID_REQUEST', error: 'Access code required' },
      { status: 401 },
    );
  }

  // Page requests → let through, frontend shows modal
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|logos/).*)'],
};
