/**
 * The workbench half of `proxy.ts`.
 *
 * It used to be guarded by `process.env.NEXT_RUNTIME !== 'edge'`: Edge
 * middleware could not read `DATABASE_URL`, so it enforced the public flag
 * alone and left the runtime half to the Node-hosted routes. A Next 16 proxy
 * always runs on the Node.js runtime, so both halves are decided here — this
 * locks that in, including the case that used to leak (public flag on, runtime
 * off).
 */
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { proxy } from '@/proxy';

/** The header `NextResponse.next()` sets; the gate's "let this request through". */
const PASS_THROUGH = 'x-middleware-next';
const WORKBENCH = '/workbench/courses';
const CLASSROOM = '/classroom/some-course';

function request(pathname: string): NextRequest {
  return new NextRequest(new URL(`http://localhost:3000${pathname}`));
}

/** Isolate the workbench gate: no access-code wall in these requests. */
function stubWorkbenchGates(options: { publicFlag: boolean; runtime: boolean }): void {
  vi.stubEnv('NEXT_PUBLIC_PRO_WORKBENCH_ENABLED', options.publicFlag ? 'true' : '');
  vi.stubEnv('OPENMAIC_AGENT_RUNTIME_ENABLED', options.runtime ? 'true' : '');
  vi.stubEnv('DATABASE_URL', options.runtime ? 'postgres://unused-in-this-test' : '');
  vi.stubEnv('ACCESS_CODE', '');
}

describe('proxy workbench gate', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers 404 when the public flag is on but the runtime is not configured', async () => {
    stubWorkbenchGates({ publicFlag: true, runtime: false });

    const response = await proxy(request(WORKBENCH));

    expect(response.status).toBe(404);
    await expect(response.text()).resolves.toBe('Not found');
  });

  it('answers 404 when the runtime is configured but the public flag is off', async () => {
    stubWorkbenchGates({ publicFlag: false, runtime: true });

    const response = await proxy(request(WORKBENCH));

    expect(response.status).toBe(404);
  });

  it('lets the workbench through when both halves are on', async () => {
    stubWorkbenchGates({ publicFlag: true, runtime: true });

    const response = await proxy(request(WORKBENCH));

    expect(response.status).toBe(200);
    expect(response.headers.get(PASS_THROUGH)).toBe('1');
  });

  it('does not gate classroom pages on the runtime', async () => {
    stubWorkbenchGates({ publicFlag: false, runtime: false });

    const response = await proxy(request(CLASSROOM));

    expect(response.headers.get(PASS_THROUGH)).toBe('1');
  });
});
