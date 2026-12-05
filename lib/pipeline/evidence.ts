import type { Anomaly, Reading, SensorInfo } from "../types";
import { HOUR } from "../detect";
import { mad, median, pearson, percentile, round } from "../detect/stats";

export type Metrics = Record<string, number | string>;
export interface NeighborData {
  info: SensorInfo;
  readings: Reading[];
  anomalies: Anomaly[];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** window mean minus median of the 48h before the window; NaN if either is unavailable. */
function windowDelta(series: Reading[], start: number, end: number) {
  const win = series.filter((r) => r.t >= start && r.t <= end).map((r) => r.v);
  const base = series.filter((r) => r.t < start && r.t >= start - 48 * HOUR).map((r) => r.v);
  return { n: win.length, delta: win.length && base.length >= 12 ? mean(win) - median(base) : NaN };
}

/** First hour in [start-6h, end+6h] where the series departs from its prior-48h median by max(5, 3*MAD) in direction sign. */
function onsetOf(series: Reading[], a: Anomaly, sign: number) {
  const base = series.filter((r) => r.t < a.start && r.t >= a.start - 48 * HOUR).map((r) => r.v);
  if (base.length < 12) return null;
  const med = median(base), thr = Math.max(5, 3 * Math.max(mad(base, med), 1));
  const win = series.filter((r) => r.t >= a.start - 6 * HOUR && r.t <= a.end + 6 * HOUR);
  const hit = win.find((r) => sign * (r.v - med) >= thr);
  const peak = win.length ? (sign > 0 ? Math.max(...win.map((r) => r.v)) : Math.min(...win.map((r) => r.v))) : NaN;
  return { onset: hit?.t ?? null, peak, med };
}

export interface Strength { components: { key: string; label: string; value: number | null; note: string }[]; overall: number; band: "Strong" | "Moderate" | "Limited" }
export interface Check { label: string; ok: boolean | null; detail: string }
export interface Reliability { name: string; isTarget: boolean; index: number; completeness: number; gaps: number; longestGapH: number; flatlines: number; zeroNeg: number; jumps: number; lastObs: number | null }

export function reliabilityOf(name: string, isTarget: boolean, series: Reading[], anomalies: Anomaly[], spanHours: number): Reliability {
  const count = (t: string) => anomalies.filter((a) => a.type === t).length;
  const completeness = Math.min(1, series.length / Math.max(1, spanHours));
  const gaps = count("gap"), flat = count("flatline"), zero = count("zero_or_negative"), jumps = count("spike") + count("drop");
  const longestGapH = Math.max(0, ...anomalies.filter((a) => a.type === "gap").map((a) => a.hours));
  const index = 100 * (0.4 * completeness + 0.2 * (1 - Math.min(1, flat / 5)) + 0.2 * (1 - Math.min(1, gaps / 10)) + 0.1 * (1 - Math.min(1, zero / 5)) + 0.1 * (1 - Math.min(1, jumps / 10)));
  return { name, isTarget, index: round(index, 0), completeness: round(completeness * 100, 1), gaps, longestGapH, flatlines: flat, zeroNeg: zero, jumps, lastObs: series.length ? series[series.length - 1].t : null };
}

export function pickPrimary(anomalies: Anomaly[], fromMs: number, toMs: number): Anomaly | null {
  const inRange = anomalies.filter((a) => a.end >= fromMs && a.start <= toMs);
  const score = (a: Anomaly) =>
    a.type === "spike" || a.type === "drop" ? 100 + (a.stats.maxAbsZ ?? 0) : a.type === "zero_or_negative" ? 60 + a.hours : a.hours;
  return inRange.sort((a, b) => score(b) - score(a))[0] ?? null;
}

export function buildEvidence(target: Reading[], neighbors: NeighborData[], a: Anomaly, spanHours: number) {
  const m: Metrics = {};
  m["anomaly.type"] = a.type;
  m["anomaly.start_utc"] = new Date(a.start).toISOString();
  m["anomaly.end_utc"] = new Date(a.end).toISOString();
  m["anomaly.hours"] = a.hours;
  for (const [k, v] of Object.entries(a.stats)) m[`anomaly.${k}`] = round(v);

  const tw = windowDelta(target, a.start, a.end);
  m["anomaly.readings_in_window"] = tw.n;
  if (Number.isFinite(tw.delta)) m["anomaly.window_delta_vs_prior48h_median"] = round(tw.delta);
  m["target.completeness_pct"] = round((target.length / spanHours) * 100, 1);
  m["target.hours_with_data"] = target.length;

  // neighbors
  const tMap = new Map(target.map((r) => [r.t, r.v]));
  const nOut = neighbors.map((n, i) => {
    const p = `neighbor.${i}`;
    const xs: number[] = [], ys: number[] = [];
    for (const r of n.readings) {
      const tv = tMap.get(r.t);
      if (tv !== undefined && !(r.t >= a.start && r.t <= a.end)) { xs.push(tv); ys.push(r.v); } // correlation outside the anomaly window
    }
    const corr = pearson(xs, ys);
    const nd = windowDelta(n.readings, a.start, a.end);
    const sameDir = Number.isFinite(nd.delta) && Number.isFinite(tw.delta) ? Math.sign(nd.delta) === Math.sign(tw.delta) && Math.abs(nd.delta) >= 3 : null;
    m[`${p}.distance_km`] = round(n.info.distanceKm ?? NaN, 1);
    if (Number.isFinite(corr)) m[`${p}.corr_outside_window`] = round(corr);
    m[`${p}.paired_obs`] = xs.length;
    m[`${p}.readings_in_window`] = nd.n;
    if (a.type === "spike" || a.type === "drop") {
      const sg = a.type === "spike" ? 1 : -1;
      const to = onsetOf(target, a, sg), no = onsetOf(n.readings, a, sg);
      if (no) {
        m[`${p}.window_extreme`] = round(no.peak);
        if (no.onset !== null && to?.onset != null) m[`${p}.onset_lag_h`] = (no.onset - to.onset) / HOUR;
        else if (no.onset === null) m[`${p}.onset_lag_h`] = "no departure from baseline";
      }
    }
    if (Number.isFinite(nd.delta)) m[`${p}.window_delta_vs_prior48h_median`] = round(nd.delta);
    const overlapping = n.anomalies.filter((x) => x.end >= a.start - 2 * HOUR && x.start <= a.end + 2 * HOUR).map((x) => x.type);
    m[`${p}.overlapping_anomalies`] = overlapping.length ? overlapping.join(",") : "none";
    return { key: p, name: n.info.name, distanceKm: round(n.info.distanceKm ?? NaN, 1), sameDirection: sameDir };
  });
  m["neighbors.count"] = neighbors.length;
  m["neighbors.reporting_in_window"] = nOut.filter((_, i) => (m[`neighbor.${i}.readings_in_window`] as number) > 0).length;
  m["neighbors.same_direction_count"] = nOut.filter((n) => n.sameDirection === true).length;

  // history (target only, excluding anomaly window)
  const hist = target.filter((r) => !(r.t >= a.start && r.t <= a.end));
  const hod = new Date(a.start).getUTCHours();
  const dow = new Date(a.start).getUTCDay();
  const vals = hist.map((r) => r.v);
  const hodVals = hist.filter((r) => new Date(r.t).getUTCHours() === hod).map((r) => r.v);
  const dowVals = hist.filter((r) => new Date(r.t).getUTCDay() === dow).map((r) => r.v);
  m["history.hour_of_day_utc"] = hod;
  m["history.hour_of_day_median"] = round(median(hodVals));
  m["history.hour_of_day_p95"] = round(percentile(hodVals, 0.95));
  m["history.weekday_median"] = round(median(dowVals));
  m["history.median_all"] = round(median(vals));
  m["history.p05_all"] = round(percentile(vals, 0.05));
  m["history.p95_all"] = round(percentile(vals, 0.95));
  m["history.max_all"] = round(Math.max(...vals));
  m["history.n_readings"] = vals.length;
  const num = (k: string) => (typeof m[k] === "number" ? (m[k] as number) : null);
  const repN = (m["neighbors.reporting_in_window"] as number) || 0;
  const paired = nOut.map((_, i) => num(`neighbor.${i}.paired_obs`) ?? 0).filter((_, i) => (num(`neighbor.${i}.readings_in_window`) ?? 0) > 0);
  const ext = num("anomaly.extreme"), hmax = num("history.max_all"), hp95 = num("history.hour_of_day_p95"), hp05 = num("history.p05_all");
  const histCtx = a.type === "spike" && ext !== null ? (hmax !== null && ext > hmax ? 1 : hp95 !== null && ext > hp95 ? 0.75 : 0.35) : a.type === "drop" && ext !== null ? (hp05 !== null && ext < hp05 ? 0.75 : 0.35) : null;
  const sameDir = num("neighbors.same_direction_count") ?? 0;
  const components: Strength["components"] = [
    { key: "anomaly", label: "Statistical anomaly strength", value: a.type === "spike" || a.type === "drop" ? Math.min(1, (a.stats.maxAbsZ ?? 0) / 10) : a.type === "zero_or_negative" ? 0.7 : Math.min(1, a.hours / (a.type === "gap" ? 12 : 24)), note: a.type === "spike" || a.type === "drop" ? "modified z-score / 10, capped at 1" : "duration-based" },
    { key: "agreement", label: "Neighbour agreement", value: repN ? sameDir / repN : null, note: repN ? `${sameDir} of ${repN} reporting neighbours moved the same direction (≥3 µg/m³)` : "no neighbours reporting in window" },
    { key: "pairs", label: "Data behind correlations", value: paired.length ? Math.min(1, paired.reduce((x, y) => x + y, 0) / paired.length / 200) : null, note: paired.length ? `mean ${Math.round(paired.reduce((x, y) => x + y, 0) / paired.length)} paired hourly observations per neighbour (200 = full score)` : "no paired data" },
    { key: "history", label: "Historical unusualness", value: histCtx, note: histCtx === null ? "not applicable to this anomaly type" : "extreme vs this sensor's own 30-day distribution" },
    { key: "complete", label: "Target data completeness", value: Math.min(1, target.length / spanHours), note: `${target.length} of ${spanHours} hourly readings present` },
  ];
  const avail = components.filter((c) => c.value !== null) as { value: number }[];
  const overall = avail.length ? avail.reduce((x, c) => x + c.value, 0) / avail.length : 0;
  const strength: Strength = { components, overall: round(overall), band: overall >= 0.75 ? "Strong" : overall >= 0.5 ? "Moderate" : "Limited" };
  const minPaired = paired.length ? Math.min(...paired) : 0;
  const checks: Check[] = [
    { label: "Same pollutant", ok: true, detail: "Every sensor was queried by OpenAQ parameter id 2 (PM2.5)." },
    { label: "Timestamps aligned", ok: true, detail: "All readings are OpenAQ hourly aggregates keyed to the UTC hour start, so target and neighbours share one time grid." },
    { label: "Enough paired observations", ok: paired.length ? minPaired >= 100 : null, detail: paired.length ? `Fewest paired hourly observations for any reporting neighbour: ${minPaired} (threshold 100).` : "No neighbours reporting." },
    { label: "Correlation measured outside the anomaly", ok: nOut.some((_, i) => num(`neighbor.${i}.corr_outside_window`) !== null), detail: "Pearson r is computed on hours outside the anomaly window, so it shows baseline co-movement, not the event itself." },
    { label: "Measured, not modelled", ok: null, detail: "OpenAQ aggregates sensor measurements, but per-sensor instrument type (reference vs low-cost) is not verified here." },
    { label: "Independent sensors", ok: null, detail: "Not verifiable: neighbours may share a network, provider or calibration, so agreement is weaker evidence than it looks." },
  ];
  return { strength, checks, metrics: Object.fromEntries(Object.entries(m).filter(([, v]) => v !== "" && !(typeof v === "number" && !Number.isFinite(v)))) as Metrics, neighborSummary: nOut };
}

export type Verdict = "real_event" | "sensor_fault" | "data_gap" | "inconclusive";
export interface Reference { verdict: Verdict; rule: string }

/** Transparent rule-based cross-check. Same inputs always give the same answer. It is deliberately simple and is shown NEXT TO the LLM verdict, never replacing it. */
export function referenceVerdict(a: Anomaly, m: Metrics): Reference {
  const repN = Number(m["neighbors.reporting_in_window"] ?? 0);
  const same = Number(m["neighbors.same_direction_count"] ?? 0);
  if (a.type === "gap") return { verdict: "data_gap", rule: "Readings are missing for 3+ consecutive hours: a reporting gap, not an abnormal value." };
  if (a.type === "flatline" || a.type === "zero_or_negative")
    return repN >= 2 ? { verdict: "sensor_fault", rule: "Flat-line / zero / negative readings are a fault signature and 2+ neighbours were reporting normally." } : { verdict: "inconclusive", rule: "Fault signature present, but fewer than 2 neighbours reporting to compare against." };
  if (repN < 2) return { verdict: "inconclusive", rule: "Fewer than 2 neighbours reported during the anomaly, so agreement cannot be judged." };
  const f = same / repN;
  if (f >= 0.6) return { verdict: "real_event", rule: `${same} of ${repN} reporting neighbours moved the same direction (≥ 60%).` };
  if (f <= 0.2) return { verdict: "sensor_fault", rule: `Only ${same} of ${repN} reporting neighbours moved with the target (≤ 20%): isolated change.` };
  return { verdict: "inconclusive", rule: `${same} of ${repN} neighbours agreed (between 20% and 60%): mixed picture.` };
}
