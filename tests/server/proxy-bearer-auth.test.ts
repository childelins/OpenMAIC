/**
 * The Bearer arm of `proxy.ts`.
 *
 * `skills/openmaic/references/live-demo.md` promises it: "Include header
 * `Authorization: Bearer <access-code>` on all API requests". M0 measured that
 * it did not exist — the Bearer and anonymous arms both answered 401, byte for
 * byte, because the header was never read — which locked out every non-browser
 * caller (the iPad shell, CLIs, third-party integrations) before it could send
 * a single request.
 */
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { proxy } from '@/proxy';
import { createAccessToken } from '@/lib/server/access-token';

const ACCESS_CODE = 'sk-test-access-code';
/** The header `NextResponse.next()` sets; the gate's "let this request through". */
const PASS_THROUGH = 'x-middleware-next';
const API_PATH = '/api/generate-classroom';
const PAGE_PATH = '/classroom/some-course';

function request(pathname: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://localhost:3000${pathname}`), { headers });
}

function useAccessCode(code: string | undefined): void {
  vi.stubEnv('ACCESS_CODE', code ?? '');
  vi.stubEnv('NEXT_PUBLIC_PRO_WORKBENCH_ENABLED', '');
  vi.stubEnv('OPENMAIC_AGENT_RUNTIME_ENABLED', '');
  vi.stubEnv('DATABASE_URL', '');
}

describe('proxy Bearer arm', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('lets an API request through with a valid Bearer access code and no cookie', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(request(API_PATH, { authorization: `Bearer ${ACCESS_CODE}` }));

    expect(response.headers.get(PASS_THROUGH)).toBe('1');
    expect(response.status).not.toBe(401);
  });

  it('accepts a lowercase scheme and surrounding whitespace', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(
      request(API_PATH, { authorization: `  bearer   ${ACCESS_CODE}  ` }),
    );

    expect(response.headers.get(PASS_THROUGH)).toBe('1');
  });

  it('rejects a wrong code that differs by a single character', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(
      request(API_PATH, { authorization: `Bearer ${ACCESS_CODE.slice(0, -1)}X` }),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ errorCode: 'INVALID_REQUEST' });
  });

  it('rejects a truncated code', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(
      request(API_PATH, { authorization: `Bearer ${ACCESS_CODE.slice(0, 5)}` }),
    );

    expect(response.status).toBe(401);
  });

  it('rejects an anonymous request with no credential at all', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(request(API_PATH));

    expect(response.status).toBe(401);
  });

  it('does not accept the signed cookie token as a Bearer credential', async () => {
    useAccessCode(ACCESS_CODE);

    // The cookie value is `timestamp.signature`; the documented Bearer
    // credential is the access code itself. Pinning the difference keeps a
    // future "let us accept both" change from being an accident.
    const response = await proxy(
      request(API_PATH, { authorization: `Bearer ${createAccessToken(ACCESS_CODE)}` }),
    );

    expect(response.status).toBe(401);
  });

  it('rejects a Bearer header with no token', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(request(API_PATH, { authorization: 'Bearer' }));

    expect(response.status).toBe(401);
  });

  it('still accepts the cookie arm', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(
      request(API_PATH, { cookie: `openmaic_access=${createAccessToken(ACCESS_CODE)}` }),
    );

    expect(response.headers.get(PASS_THROUGH)).toBe('1');
  });

  it('still rejects a forged cookie', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(request(API_PATH, { cookie: 'openmaic_access=1234.deadbeef' }));

    expect(response.status).toBe(401);
  });

  it('lets page requests through without credentials so the modal can render', async () => {
    useAccessCode(ACCESS_CODE);

    const response = await proxy(request(PAGE_PATH));

    expect(response.headers.get(PASS_THROUGH)).toBe('1');
  });

  it('does not gate anything when no access code is configured', async () => {
    useAccessCode(undefined);

    const response = await proxy(request(API_PATH));

    expect(response.headers.get(PASS_THROUGH)).toBe('1');
  });
});
