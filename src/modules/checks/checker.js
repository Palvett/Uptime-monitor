import { ENV } from '#src/config/env.js';

const elapsedMs = (start) => Math.round(performance.now() - start);

// Performs ONE check and always returns a result object. It never throws.
// `fetchImpl` and `timeoutMs` can be overridden, which makes this easy to test.
export const performCheck = async (monitor, { timeoutMs = ENV.CHECK_TIMEOUT_MS, fetchImpl = fetch } = {}) => {
  const start = performance.now();

  try {
    const res = await fetchImpl(monitor.url, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs), // gives up after timeoutMs
    });
    const latency_ms = elapsedMs(start);

    // We only need the status line, so don't download the body.
    await res.body?.cancel();

    // A reply arrived. Is it the status we expected?
    if (res.status === monitor.expected_status) {
      return { ok: true, status_code: res.status, latency_ms, error: null };
    }
    return {
      ok: false,
      status_code: res.status,
      latency_ms,
      error: `Expected status ${monitor.expected_status} but got ${res.status}`,
    };
  } catch (err) {
    // No reply at all: timeout, DNS failure, connection refused, TLS error...
    const latency_ms = elapsedMs(start);
    const error =
      err.name === 'TimeoutError'
        ? `Timeout after ${timeoutMs}ms`
        : `Network error: ${err.cause?.code ?? err.cause?.error?.code ?? err.message}`;
    return { ok: false, status_code: null, latency_ms, error };
  }
};
