/**
 * The documented quota contract at the route that spends the money.
 *
 * live-demo.md specifies the exact shape a caller can rely on: `403` with
 * `Daily quota exhausted`. This test pins that at `POST /api/generate-classroom`
 * — the endpoint that starts a real, billable generation — because the module
 * test alone would not catch the check being wired up after the job is created,
 * or the response being the wrong status or code.
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

import { POST } from '@/app/api/generate-classroom/route';
import { quotaSubject } from '@/lib/server/generation-quota';

const createJob = vi.fn(async (jobId: string) => ({
  id: jobId,
  status: 'queued' as const,
  step: 'queued' as const,
  message: 'queued',
}));
const runJob = vi.fn(async () => undefined);

vi.mock('@/lib/server/classroom-job-store', () => ({
  createClassroomGenerationJob: (jobId: string) => createJob(jobId),
}));
vi.mock('@/lib/server/classroom-job-runner', () => ({
  runClassroomGenerationJob: () => runJob(),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  // The real `after()` needs a request scope Next owns; the scheduling is not
  // what this test is about, the admission decision is.
  after: (callback: () => unknown) => {
    void callback;
  },
}));

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quota-route-test-'));
  vi.stubEnv('ACCESS_CODE', 'sk-route-test-code');
  vi.stubEnv('GENERATION_DAILY_QUOTA', '1');
  // The quota module reads its directory from cwd; point the process at the
  // temp dir so the test never touches the repo's data/ directory.
  vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);
  createJob.mockClear();
  runJob.mockClear();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

function generateRequest(requirement = 'Explain prime numbers'): NextRequest {
  return new NextRequest(new URL('http://localhost:3000/api/generate-classroom'), {
    method: 'POST',
    headers: { authorization: 'Bearer sk-route-test-code', 'content-type': 'application/json' },
    body: JSON.stringify({ requirement }),
  });
}

describe('POST /api/generate-classroom quota', () => {
  it('admits the first generation and advertises the allowance', async () => {
    const response = await POST(generateRequest());

    expect(response.status).toBe(202);
    expect(response.headers.get('RateLimit-Limit')).toBe('1');
    expect(response.headers.get('RateLimit-Remaining')).toBe('0');
    expect(createJob).toHaveBeenCalledTimes(1);
  });

  it('answers the documented 403 on the next one', async () => {
    await POST(generateRequest());

    const response = await POST(generateRequest());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      errorCode: 'QUOTA_EXHAUSTED',
      error: 'Daily quota exhausted',
    });
    expect(response.headers.get('Retry-After')).toBeTruthy();
    expect(response.headers.get('RateLimit-Remaining')).toBe('0');
  });

  it('does not create a job once the quota is exhausted', async () => {
    await POST(generateRequest());
    createJob.mockClear();

    await POST(generateRequest());

    expect(createJob).not.toHaveBeenCalled();
  });

  it('charges the tenant identified by the access code', async () => {
    await POST(generateRequest());
    await POST(generateRequest());

    // The ledger names the tenant by digest; the quota is per access code until
    // accounts land (M1-6), so the file must be keyed by exactly that subject.
    const written = await fs.readFile(
      path.join(tmpDir, 'data', 'quota', `${today()}.jsonl`),
      'utf-8',
    );
    expect(written).toContain(quotaSubject('sk-route-test-code'));
    expect(written).not.toContain('sk-route-test-code');
  });

  it('trusts the gate rather than authenticating on its own', async () => {
    // Called directly, the route admits the request: authentication is proxy.ts's
    // job (see tests/server/proxy-bearer-auth.test.ts), and this records that
    // division instead of leaving it to be discovered. If the route ever grows
    // its own check, this is the test that should change deliberately.
    const response = await POST(generateRequest());

    expect(response.status).toBe(202);
  });
});

describe('POST /api/generate-classroom quota disabled', () => {
  beforeEach(() => {
    vi.stubEnv('GENERATION_DAILY_QUOTA', '0');
  });

  it('admits every generation and advertises no limit', async () => {
    for (let i = 0; i < 3; i += 1) {
      const response = await POST(generateRequest());
      expect(response.status).toBe(202);
      expect(response.headers.get('RateLimit-Limit')).toBeNull();
    }
    expect(createJob).toHaveBeenCalledTimes(3);
  });
});

function today(): string {
  return new Date().toISOString().slice(0, 10);
}
