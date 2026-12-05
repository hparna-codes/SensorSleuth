import type { Investigation } from "./pipeline";

const HOUR = 3600_000;
export interface Explanation { title: string; how: string; details: string[]; table?: { head: string[]; rows: (string | number)[][] } }

const FORMULAS: Record<string, string> = {
  corr_outside_window: "Pearson correlation r between hourly target and neighbour PM2.5, using only hours present in both series and OUTSIDE the anomaly window (so it describes normal co-movement, not the event itself).",
  paired_obs: "Number of hours where both the target and this neighbour have a reading, outside the anomaly window. This is the sample size behind the correlation.",
  window_delta_vs_prior48h_median: "mean(readings inside the anomaly window) − median(readings in the 48 h before the window). Positive = higher than usual.",
  readings_in_window: "How many hourly readings this sensor has inside the anomaly window (0 = not reporting).",
  distance_km: "Great-circle (haversine) distance to the target sensor.",
  overlapping_anomalies: "Anomaly types detected on this neighbour within ±2 h of the target's anomaly (same detector, same thresholds).",
  onset_lag_h: "Hours between the target's first departure from its 48 h baseline and this neighbour's. Departure = ≥ max(5, 3×MAD) µg/m³ from the prior-48 h median, searched from 6 h before to 6 h after the window. 0 = simultaneous.",
  window_extreme: "Most extreme neighbour reading between 6 h before and 6 h after the window, in the direction of the target's anomaly.",
};

function neighborTable(inv: Investigation, i: number): Explanation["table"] {
  const a = inv.primary!;
  const n = inv.series.neighbors[i];
  const tm = new Map(inv.series.target.map((r) => [r.t, r.v]));
  const nm = new Map(n.readings.map((r) => [r.t, r.v]));
  const rows: (string | number)[][] = [];
  for (let t = a.start - 6 * HOUR; t <= a.end + 6 * HOUR; t += HOUR) {
    rows.push([new Date(t).toISOString().slice(5, 16).replace("T", " "), tm.get(t) ?? "–", nm.get(t) ?? "–", t >= a.start && t <= a.end ? "◀ anomaly" : ""]);
  }
  return { head: ["UTC hour", "Target", n.name.slice(0, 18), ""], rows };
}

export function explain(key: string, inv: Investigation): Explanation {
  const a = inv.primary;
  const m = key.match(/^neighbor\.(\d+)\.(.+)$/);
  if (m && a) {
    const i = Number(m[1]);
    const n = inv.series.neighbors[i];
    if (n) {
      return {
        title: `${n.name} · ${n.distanceKm.toFixed(1)} km from target · ${m[2].replace(/_/g, " ")}`,
        how: FORMULAS[m[2]] ?? "Pre-computed neighbour statistic.",
        details: [
          `Value: ${String(inv.metrics?.[key])}`,
          `Anomaly window: ${new Date(a.start).toISOString().slice(0, 16)} → ${new Date(a.end).toISOString().slice(0, 16)} UTC (${a.hours} h)`,
          `Paired hourly observations outside window: ${String(inv.metrics?.[`neighbor.${i}.paired_obs`] ?? "n/a")}`,
        ],
        table: neighborTable(inv, i),
      };
    }
  }
  if (key.startsWith("anomaly.") && a) {
    const rows = inv.series.target.filter((r) => r.t >= a.start - 6 * HOUR && r.t <= a.end + 6 * HOUR).map((r) => [new Date(r.t).toISOString().slice(5, 16).replace("T", " "), r.v, r.t >= a.start && r.t <= a.end ? "◀ anomaly" : ""]);
    return {
      title: `Target sensor · ${key.replace("anomaly.", "").replace(/_/g, " ")}`,
      how: "Computed by the deterministic detector (no LLM): modified z-score = 0.6745 × (x − median) / MAD against the trailing 48 h, flagged at |z| ≥ 3.5 and |Δ| ≥ 10 µg/m³. Flat-lines: ≥ 6 identical hourly values. Gaps: ≥ 3 missing hours.",
      details: [`Value: ${String(inv.metrics?.[key])}`],
      table: { head: ["UTC hour", "Target µg/m³", ""], rows },
    };
  }
  if (key.startsWith("history.")) return { title: "Target sensor history", how: "Computed on the target's own readings over the fetched window (up to 30 days), EXCLUDING the anomaly window. 'hour_of_day' uses readings from the same UTC hour on other days; p95/p05 are 95th/5th percentiles.", details: [`Value: ${String(inv.metrics?.[key])}`, `Based on ${String(inv.metrics?.["history.n_readings"])} readings`] };
  if (key.startsWith("neighbors.")) return { title: "Neighbour network summary", how: "Counts across the (up to 5) nearest sensors within 10 km that have data. 'Same direction' requires the neighbour's window delta to share the target's sign and be ≥ 3 µg/m³.", details: [`Value: ${String(inv.metrics?.[key])}`] };
  if (key.startsWith("target.")) return { title: "Target data quality", how: "Hourly readings present divided by hours in the fetched window.", details: [`Value: ${String(inv.metrics?.[key])}`] };
  return { title: key, how: "Pre-computed metric.", details: [`Value: ${String(inv.metrics?.[key] ?? "not found in provided data")}`] };
}
