import type { Anomaly, Reading } from "../types";
import { mad, median, round } from "./stats";

export const HOUR = 3600_000;

export interface DetectOpts {
  windowHours?: number; // trailing baseline window
  zThreshold?: number; // modified z-score cutoff
  minAbsDelta?: number; // ignore deviations smaller than this (ug/m3)
  flatlineHours?: number;
  gapHours?: number;
}

const DEFAULTS: Required<DetectOpts> = {
  windowHours: 48,
  zThreshold: 3.5,
  minAbsDelta: 10,
  flatlineHours: 6,
  gapHours: 3,
};

/** Merge consecutive flagged indices into runs. */
function runs(idx: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const i of idx) {
    const last = out[out.length - 1];
    if (last && i === last[1] + 1) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}

/** Spikes/drops: modified z-score (0.6745*(x-median)/MAD) vs a trailing window. */
export function detectSpikesDrops(series: Reading[], opts: DetectOpts = {}): Anomaly[] {
  const o = { ...DEFAULTS, ...opts };
  const up: number[] = [], down: number[] = [];
  const zs = new Map<number, { z: number; med: number }>();
  for (let i = 0; i < series.length; i++) {
    const base: number[] = [];
    for (let j = i - 1; j >= 0 && series[i].t - series[j].t <= o.windowHours * HOUR; j--) base.push(series[j].v);
    if (base.length < 12) continue;
    const med = median(base);
    const m = Math.max(mad(base, med), 1); // floor MAD at 1 ug/m3 to avoid divide-by-~0
    const delta = series[i].v - med;
    const z = (0.6745 * delta) / m;
    if (Math.abs(z) >= o.zThreshold && Math.abs(delta) >= o.minAbsDelta) {
      (delta > 0 ? up : down).push(i);
      zs.set(i, { z, med });
    }
  }
  const build = (type: "spike" | "drop", idx: number[]): Anomaly[] =>
    runs(idx).map(([a, b]) => {
      const seg = series.slice(a, b + 1);
      const extreme = type === "spike" ? Math.max(...seg.map((r) => r.v)) : Math.min(...seg.map((r) => r.v));
      const peakIdx = a + seg.findIndex((r) => r.v === extreme);
      const info = zs.get(peakIdx) ?? zs.get(a)!;
      return {
        type,
        start: series[a].t,
        end: series[b].t,
        hours: b - a + 1,
        stats: { extreme: round(extreme), baselineMedian: round(info.med), maxAbsZ: round(Math.abs(info.z)) },
      };
    });
  return [...build("spike", up), ...build("drop", down)];
}

/** Flat-lines: the same value repeated for >= flatlineHours consecutive hourly readings. */
export function detectFlatlines(series: Reading[], opts: DetectOpts = {}): Anomaly[] {
  const o = { ...DEFAULTS, ...opts };
  const out: Anomaly[] = [];
  let s = 0;
  for (let i = 1; i <= series.length; i++) {
    const same = i < series.length && series[i].v === series[s].v && series[i].t - series[i - 1].t === HOUR;
    if (same) continue;
    const len = i - s;
    if (len >= o.flatlineHours) {
      out.push({ type: "flatline", start: series[s].t, end: series[i - 1].t, hours: len, stats: { value: series[s].v } });
    }
    s = i;
  }
  return out;
}

/** Reporting gaps: >= gapHours consecutive missing hours between readings (inside the series span). */
export function detectGaps(series: Reading[], opts: DetectOpts = {}): Anomaly[] {
  const o = { ...DEFAULTS, ...opts };
  const out: Anomaly[] = [];
  for (let i = 1; i < series.length; i++) {
    const missing = (series[i].t - series[i - 1].t) / HOUR - 1;
    if (missing >= o.gapHours) {
      out.push({
        type: "gap",
        start: series[i - 1].t + HOUR,
        end: series[i].t - HOUR,
        hours: missing,
        stats: { missingHours: missing, valueBefore: series[i - 1].v, valueAfter: series[i].v },
      });
    }
  }
  return out;
}

/** Zero or negative readings (physically implausible for PM2.5 or typical of fault codes). */
export function detectZeroNegative(series: Reading[]): Anomaly[] {
  const idx = series.map((r, i) => (r.v <= 0 ? i : -1)).filter((i) => i >= 0);
  return runs(idx).map(([a, b]) => ({
    type: "zero_or_negative" as const,
    start: series[a].t,
    end: series[b].t,
    hours: b - a + 1,
    stats: { min: Math.min(...series.slice(a, b + 1).map((r) => r.v)) },
  }));
}

export function detectAll(series: Reading[], opts: DetectOpts = {}): Anomaly[] {
  return [
    ...detectSpikesDrops(series, opts),
    ...detectFlatlines(series, opts),
    ...detectGaps(series, opts),
    ...detectZeroNegative(series),
  ].sort((a, b) => a.start - b.start);
}
