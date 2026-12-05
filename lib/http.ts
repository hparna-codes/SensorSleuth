/** fetch with timeout, exponential backoff + jitter, and 429 / Retry-After handling. */
export interface RetryOpts {
  retries?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  { retries = 4, timeoutMs = 15000, baseDelayMs = 500 }: RetryOpts = {}
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      if (res.ok) return res;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === retries) {
        throw new Error(`HTTP ${res.status} ${res.statusText} for ${url.split("?")[0]}`);
      }
      const ra = Number(res.headers.get("retry-after"));
      const delay = ra > 0 ? ra * 1000 : baseDelayMs * 2 ** attempt + Math.random() * 250;
      lastErr = new Error(`HTTP ${res.status}`);
      await sleep(Math.min(delay, 15000));
    } catch (e) {
      lastErr = e;
      if (e instanceof Error && e.message.startsWith("HTTP ")) throw e;
      if (attempt === retries) break;
      await sleep(baseDelayMs * 2 ** attempt + Math.random() * 250);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("request failed");
}
