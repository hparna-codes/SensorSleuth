/** Minimal in-memory sliding-window limiter + daily cap. Per serverless instance: a best-effort guard, not a hard global quota. */
const hits = new Map<string, number[]>();
const daily = { day: "", n: 0 };

export function limit(key: string, max: number, windowMs: number, now = Date.now()): { ok: boolean; retryAfterS: number } {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return { ok: false, retryAfterS: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return { ok: true, retryAfterS: 0 };
}

/** Caps total LLM-spending requests per UTC day. */
export function dailyCap(max: number, now = Date.now()): boolean {
  const day = new Date(now).toISOString().slice(0, 10);
  if (daily.day !== day) { daily.day = day; daily.n = 0; }
  if (daily.n >= max) return false;
  daily.n++;
  return true;
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}
