import { describe, expect, it } from "vitest";
import { detectAll, detectFlatlines, detectGaps, detectSpikesDrops, detectZeroNegative } from "../lib/detect";
import { mad, median, pearson } from "../lib/detect/stats";

const H = 3600_000;
const T0 = Date.UTC(2026, 0, 1);
const mk = (vals: (number | null)[]) =>
  vals.flatMap((v, i) => (v === null ? [] : [{ t: T0 + i * H, v }]));
const noisy = (n: number, base = 20) => Array.from({ length: n }, (_, i) => base + ((i * 7) % 5) - 2);

describe("stats", () => {
  it("median/mad", () => {
    expect(median([1, 3, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(mad([1, 1, 2, 2, 4, 6, 9])).toBe(1);
  });
  it("pearson", () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1);
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1);
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNaN();
  });
});

describe("detectSpikesDrops", () => {
  it("flags a spike and a drop, not normal noise", () => {
    const v = noisy(60);
    v[30] = 150;
    v[31] = 140;
    v[50] = 0.5;
    const a = detectSpikesDrops(mk(v));
    const spike = a.find((x) => x.type === "spike")!;
    expect(spike.hours).toBe(2);
    expect(spike.stats.extreme).toBe(150);
    expect(a.some((x) => x.type === "drop")).toBe(true);
    expect(detectSpikesDrops(mk(noisy(60)))).toHaveLength(0);
  });
  it("ignores small absolute deviations on a very stable series", () => {
    const v = Array(60).fill(5);
    v[40] = 9;
    expect(detectSpikesDrops(mk(v))).toHaveLength(0);
  });
});

describe("detectFlatlines", () => {
  it("flags 6+ identical hours only", () => {
    const v = noisy(30);
    for (let i = 10; i < 16; i++) v[i] = 33; // 6 hours
    for (let i = 20; i < 25; i++) v[i] = 41; // 5 hours -> ignored
    const a = detectFlatlines(mk(v));
    expect(a).toHaveLength(1);
    expect(a[0].hours).toBe(6);
    expect(a[0].stats.value).toBe(33);
  });
});

describe("detectGaps", () => {
  it("flags 3+ missing hours with before/after values", () => {
    const v: (number | null)[] = noisy(30);
    v[10] = v[11] = v[12] = v[13] = null;
    v[20] = null; // single missing hour -> ignored
    const a = detectGaps(mk(v));
    expect(a).toHaveLength(1);
    expect(a[0].hours).toBe(4);
    expect(a[0].start).toBe(T0 + 10 * H);
  });
});

describe("detectZeroNegative", () => {
  it("flags zero and negative runs", () => {
    const v = noisy(20);
    v[5] = 0;
    v[6] = -3;
    const a = detectZeroNegative(mk(v));
    expect(a).toHaveLength(1);
    expect(a[0].stats.min).toBe(-3);
  });
});

describe("detectAll", () => {
  it("returns anomalies sorted by start", () => {
    const v: (number | null)[] = noisy(80);
    v[60] = 200;
    for (let i = 20; i < 27; i++) v[i] = 18;
    const a = detectAll(mk(v));
    expect(a.map((x) => x.start)).toEqual([...a.map((x) => x.start)].sort((x, y) => x - y));
    expect(a.map((x) => x.type)).toContain("flatline");
    expect(a.map((x) => x.type)).toContain("spike");
  });
});
