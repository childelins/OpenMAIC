import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerProcessSignalHooks } from '@/lib/server/process-signal-hooks';

describe('process signal hooks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers both stop signals and runs the shutdown each one carries', () => {
    const once = vi.spyOn(process, 'once').mockReturnValue(process);
    const shutdown = vi.fn(async () => {});

    registerProcessSignalHooks(shutdown);

    expect(once.mock.calls.map(([signal]) => signal)).toEqual(['SIGTERM', 'SIGINT']);

    // Invoking the registered listeners is what the OS does when the process is
    // asked to stop; both must reach the same memoized drain.
    for (const [, listener] of once.mock.calls) {
      (listener as () => void)();
    }
    expect(shutdown).toHaveBeenCalledTimes(2);
  });
});
