import { afterEach, describe, expect, it, vi } from "vitest";
import { detectAll } from "../lib/detect";
import { buildEvidence, pickPrimary, referenceVerdict, reliabilityOf, type NeighborData } from "../lib/pipeline/evidence";
import { fetchWithRetry } from "../lib/http";
import { dailyCap, limit } from "../lib/ratelimit";
import { explain } from "../lib/explain";
import type { Investigation } from "../lib/pipeline";

const H = 3600_000;
const T0 = Date.UTC(2026, 0, 1);
const N = 24 * 10;
const base = (i: number) => 20 + ((i * 7) % 5) - 2;
const series = (spikeAt: number, spike = 120) => Array.from({ length: N }, (_, i) => ({ t: T0 + i * H, v: i === spikeAt || i === spikeAt + 1 ? spike : base(i) }));
const info = (i: number) => ({ sensorId: i, locationId: i, name: `n${i}`, lat: 0, lon: 0, datetimeFirst: null, datetimeLast: null, distanceKm: i + 1 });

describe("evidence builder", () => {
  const spikeAt = 150;
  const target = series(spikeAt);
  const mkN = (spike: boolean, i: number): NeighborData => { const r = spike ? series(spikeAt, 90) : series(-10); return { info: info(i), readings: r, anomalies: detectAll(r) }; };

  it("picks the strongest anomaly in range and builds strength from real numbers", () => {
    const an = detectAll(target);
    const primary = pickPrimary(an, T0, T0 + N * H)!;
    expect(primary.type).toBe("spike");
    const { strength, metrics, checks } = buildEvidence(target, [mkN(true, 0), mkN(true, 1), mkN(false, 2)], primary, N);
    expect(metrics["neighbors.count"]).toBe(3);
    expect(Number(metrics["neighbors.same_direction_count"])).toBe(2); // the flat neighbour must not count
    expect(strength.overall).toBeGreaterThan(0.5);
    expect(strength.components.find((c) => c.key === "agreement")!.value).toBeCloseTo(2 / 3, 2);
    expect(checks.some((c) => c.label === "Independent sensors" && c.ok === null)).toBe(true); // unverifiable stays unverified
  });

  it("neighbour agreement is null (not zero) when no neighbour reports in the window", () => {
    const primary = pickPrimary(detectAll(target), T0, T0 + N * H)!;
    const empty: NeighborData = { info: info(0), readings: [], anomalies: [] };
    const { strength } = buildEvidence(target, [empty], primary, N);
    expect(strength.components.find((c) => c.key === "agreement")!.value).toBeNull();
  });

  it("reliability index drops with gaps and flat-lines", () => {
    const clean = reliabilityOf("a", true, series(-10), [], N);
    const bad = reliabilityOf("b", true, series(-10).filter((_, i) => i % 3 !== 0), detectAll(series(-10).filter((_, i) => i % 3 !== 0)), N);
    expect(clean.index).toBeGreaterThan(bad.index);
  });
});

describe("fetchWithRetry", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("retries 429 with Retry-After then succeeds", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response("", { status: 429, headers: { "retry-after": "0" } })).mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const res = await fetchWithRetry("https://x.test/a", {}, { baseDelayMs: 1, retries: 3 });
    expect(await res.text()).toBe("ok");
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("does not retry a 400", async () => {
    const f = vi.fn().mockResolvedValue(new Response("", { status: 400 }));
    vi.stubGlobal("fetch", f);
    await expect(fetchWithRetry("https://x.test/a", {}, { baseDelayMs: 1 })).rejects.toThrow("HTTP 400");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("gives up after the retry limit", async () => {
    const f = vi.fn().mockResolvedValue(new Response("", { status: 503 }));
    vi.stubGlobal("fetch", f);
    await expect(fetchWithRetry("https://x.test/a", {}, { baseDelayMs: 1, retries: 2 })).rejects.toThrow("HTTP 503");
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe("rate limiter", () => {
  it("blocks after max hits inside the window and recovers after it", () => {
    const k = "t-" + Math.random();
    expect(limit(k, 2, 1000, 0).ok).toBe(true);
    expect(limit(k, 2, 1000, 10).ok).toBe(true);
    const blocked = limit(k, 2, 1000, 20);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterS).toBeGreaterThan(0);
    expect(limit(k, 2, 1000, 1500).ok).toBe(true);
  });
  it("daily cap stops after the maximum", () => {
    const day = Date.UTC(2030, 5, 1);
    expect([1, 2, 3].map(() => dailyCap(2, day))).toEqual([true, true, false]);
  });
});

describe("explain (evidence tracing)", () => {
  it("returns the underlying paired measurements for a neighbour metric", () => {
    const target = series(100);
    const a = detectAll(target).find((x) => x.type === "spike")!;
    const inv = { primary: a, metrics: { "neighbor.0.corr_outside_window": 0.9, "neighbor.0.paired_obs": 200 }, series: { target, neighbors: [{ name: "n0", distanceKm: 1, lat: 0, lon: 0, readings: series(100, 80) }] } } as unknown as Investigation;
    const ex = explain("neighbor.0.corr_outside_window", inv);
    expect(ex.table!.rows.length).toBeGreaterThan(5);
    expect(ex.how).toMatch(/Pearson/);
  });
});

describe("referenceVerdict (deterministic cross-check)", () => {
  const a = (type: string) => ({ type, start: 0, end: 0, hours: 1, stats: {} }) as never;
  const m = (rep: number, same: number) => ({ "neighbors.reporting_in_window": rep, "neighbors.same_direction_count": same });
  it("is stable and follows the documented rules", () => {
    expect(referenceVerdict(a("spike"), m(5, 5)).verdict).toBe("real_event");
    expect(referenceVerdict(a("spike"), m(5, 0)).verdict).toBe("sensor_fault");
    expect(referenceVerdict(a("spike"), m(5, 2)).verdict).toBe("inconclusive");
    expect(referenceVerdict(a("spike"), m(1, 1)).verdict).toBe("inconclusive");
    expect(referenceVerdict(a("gap"), m(0, 0)).verdict).toBe("data_gap");
    expect(referenceVerdict(a("flatline"), m(3, 0)).verdict).toBe("sensor_fault");
    expect(JSON.stringify(referenceVerdict(a("spike"), m(5, 5)))).toBe(JSON.stringify(referenceVerdict(a("spike"), m(5, 5))));
  });
});

describe("shared store fallback", () => {
  it("uses in-memory limiting when no database is configured", async () => {
    const { sharedLimit, sharedStoreEnabled } = await import("../lib/store");
    expect(sharedStoreEnabled).toBe(false);
    const k = "s-" + Math.random();
    expect((await sharedLimit(k, 1, 1000)).ok).toBe(true);
    expect((await sharedLimit(k, 1, 1000)).ok).toBe(false);
  });
});
