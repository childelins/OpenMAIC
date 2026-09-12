/**
 * Process-signal teardown hooks.
 *
 * A module of its own rather than two lines at the bottom of
 * `instrumentation.ts`, because instrumentation is compiled for BOTH runtimes:
 * Next builds it into the Edge bundle too (the proxy/middleware compilation
 * pulls it in), and the Edge analysis reports `process.once` — a Node API it
 * cannot support — as "A Node.js API is used ... Ecmascript file had an error"
 * on every request that compilation serves. The call was never reachable
 * there: `register` returns immediately unless `NEXT_RUNTIME === 'nodejs'`. The
 * warning was pure noise, but it printed per request and buried the real log.
 *
 * The import that reaches this module is the dynamic one sitting behind that
 * same guard in `instrumentation.ts`, so the Edge compilation never sees the
 * `process.once` call at all while the Node compilation is unchanged — the
 * import is awaited before `register` returns, so the handlers are installed
 * before the server can serve a request, exactly as when they lived inline.
 */

/**
 * Install the teardown handlers for the signals a server is stopped with.
 *
 * `shutdown` is expected to be idempotent (instrumentation memoizes it), since
 * a process can receive both signals — for example an interactive Ctrl-C
 * sends SIGINT to the group after a SIGTERM shutdown has already begun.
 */
export function registerProcessSignalHooks(shutdown: () => Promise<void>): void {
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}
