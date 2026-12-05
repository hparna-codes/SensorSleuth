import { cached } from "./cache";
import { limit } from "./ratelimit";
import { log } from "./log";

const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
/** True when a shared Postgres (Supabase) is configured; otherwise everything stays per-instance in memory. */
export const sharedStoreEnabled = !!(URL_ && KEY);

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: KEY!, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(4000) });
}

export async function kvGet<T>(key: string): Promise<T | null> {
  if (!sharedStoreEnabled) return null;
  try {
    const r = await rest(`kv_cache?key=eq.${encodeURIComponent(key)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=value`);
    const rows = (await r.json()) as { value: T }[];
    return rows[0]?.value ?? null;
  } catch (e) { log("store.error", { op: "get", error: String(e) }); return null; }
}

export async function kvSet(key: string, value: unknown, ttlMs: number): Promise<void> {
  if (!sharedStoreEnabled) return;
  try {
    await rest("kv_cache", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ key, value, expires_at: new Date(Date.now() + ttlMs).toISOString() }) });
  } catch (e) { log("store.error", { op: "set", error: String(e) }); }
}

/** memory cache first, then shared cache, then compute. The same call shape as lib/cache.cached. */
export async function sharedCached<T>(key: string, ttlMs: number, fn: () => Promise<T>, shouldStore: (v: T) => boolean = () => true): Promise<{ value: T; hit: boolean }> {
  let computed = false;
  const value = await cached(key, ttlMs, async () => {
    const remote = await kvGet<T>(key);
    if (remote) return remote;
    computed = true;
    const v = await fn();
    if (shouldStore(v)) await kvSet(key, v, ttlMs);
    return v;
  });
  return { value, hit: !computed };
}

/** Sliding-window limiter shared across instances when the store is configured. */
export async function sharedLimit(key: string, max: number, windowMs: number): Promise<{ ok: boolean; retryAfterS: number }> {
  if (!sharedStoreEnabled) return limit(key, max, windowMs);
  try {
    const since = new Date(Date.now() - windowMs).toISOString();
    const r = await rest(`rate_hits?key=eq.${encodeURIComponent(key)}&at=gt.${encodeURIComponent(since)}&select=at&order=at.asc`);
    const rows = (await r.json()) as { at: string }[];
    if (rows.length >= max) return { ok: false, retryAfterS: Math.max(1, Math.ceil((Date.parse(rows[0].at) + windowMs - Date.now()) / 1000)) };
    await rest("rate_hits", { method: "POST", body: JSON.stringify({ key }) });
    return { ok: true, retryAfterS: 0 };
  } catch (e) { log("store.error", { op: "limit", error: String(e) }); return limit(key, max, windowMs); }
}
