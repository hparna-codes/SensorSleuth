"use client";
import { useEffect, useMemo, useState } from "react";
import type { Investigation } from "@/lib/pipeline";
import type { Anomaly, Reading } from "@/lib/types";
import { detectAll, HOUR } from "@/lib/detect";
import { median, pearson, round } from "@/lib/detect/stats";
import { Panel, TYPE_COLOR, fmtT, typeLabel } from "./Dashboard";
import { loadHistory } from "@/lib/history";

/* ---------- Event fingerprint (deterministic) ---------- */
export interface Fingerprint { magnitude: number; duration: number; riseRate: number; recoveryH: number | null; sensors: number | null }

export function fingerprintOf(series: Reading[], a: Anomaly, sensors: number | null): Fingerprint {
  const base = a.stats.baselineMedian ?? median(series.filter((r) => r.t < a.start).slice(-48).map((r) => r.v));
  const mag = Math.abs((a.stats.extreme ?? base) - base);
  let rise = 0;
  for (let i = 1; i < series.length; i++) if (series[i].t >= a.start - HOUR && series[i].t <= a.end && series[i].t - series[i - 1].t === HOUR) rise = Math.max(rise, Math.abs(series[i].v - series[i - 1].v));
  const tol = Math.max(3, 0.25 * mag);
  const after = series.filter((r) => r.t > a.end && r.t <= a.end + 48 * HOUR);
  const back = after.find((r) => Math.abs(r.v - base) <= tol);
  return { magnitude: round(mag), duration: a.hours, riseRate: round(rise), recoveryH: back ? (back.t - a.end) / HOUR : null, sensors };
}

export function FingerprintPanel({ inv, onPick }: { inv: Investigation; onPick: (a: Anomaly) => void }) {
  const p = inv.primary;
  const data = useMemo(() => {
    if (!p) return null;
    const same = inv.anomalies.filter((a) => (a.type === "spike" || a.type === "drop") && !(a.start === p.start && a.type === p.type));
    const fpOf = (a: Anomaly) => fingerprintOf(inv.series.target, a, null);
    const fp = fingerprintOf(inv.series.target, p, 1 + Number(inv.metrics?.["neighbors.same_direction_count"] ?? 0));
    const others = same.map((a) => ({ a, f: fpOf(a) }));
    const sc = (k: "magnitude" | "duration" | "riseRate") => Math.max(1, fp[k], ...others.map((o) => o.f[k]));
    const dist = (f: Fingerprint) => Math.sqrt((["magnitude", "duration", "riseRate"] as const).reduce((s, k) => s + ((f[k] - fp[k]) / sc(k)) ** 2, 0) / 3);
    const sim = others.filter((o) => o.a.type === p.type).map((o) => ({ ...o, sim: 1 / (1 + 4 * dist(o.f)) })).sort((x, y) => y.sim - x.sim).slice(0, 3);
    return { fp, sim };
  }, [inv, p]);
  const past = useMemo(() => {
    if (!p || !data) return [];
    const id = `${inv.sensor.sensorId}|${p.type}|${p.start}`;
    const h = loadHistory().filter((x) => x.id !== id && x.fp);
    const sc = (k: "magnitude" | "duration" | "riseRate") => Math.max(1, data.fp[k], ...h.map((x) => x.fp![k]));
    return h.map((x) => ({ x, sim: 1 / (1 + 4 * Math.sqrt((["magnitude", "duration", "riseRate"] as const).reduce((s, k) => s + ((x.fp![k] - data.fp[k]) / sc(k)) ** 2, 0) / 3)) })).sort((a, b) => b.sim - a.sim).slice(0, 3);
  }, [inv, p, data]);
  const board = useMemo(() => {
    const items: { name: string; a: Anomaly; target: boolean; mag: number }[] = [];
    const add = (name: string, series: Reading[], target: boolean) => detectAll(series).filter((a) => a.type === "spike" || a.type === "drop").forEach((a) => items.push({ name, a, target, mag: Math.abs(a.stats.extreme - a.stats.baselineMedian) }));
    add(inv.sensor.name, inv.series.target, true);
    inv.series.neighbors.forEach((n) => add(n.name, n.readings, false));
    return items.sort((x, y) => (y.a.stats.maxAbsZ ?? 0) - (x.a.stats.maxAbsZ ?? 0)).slice(0, 8);
  }, [inv]);
  if (!p || !data) return null;
  const f = data.fp;
  const cell = (k: string, v: string) => (<div className="rounded-md bg-black/25 p-2"><div className="text-[10px] uppercase tracking-wider text-amber-300/60">{k}</div><div className="font-mono text-lg font-bold">{v}</div></div>);
  return (
    <Panel title="Event fingerprint · statistical signature">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {cell("Magnitude", `${f.magnitude} µg/m³`)}{cell("Duration", `${f.duration} h`)}{cell("Peak rise", `${f.riseRate} /h`)}
        {cell("Sensors involved", f.sensors === null ? "–" : `${f.sensors} of ${inv.series.neighbors.length + 1}`)}{cell("Recovery", f.recoveryH === null ? "not within 48 h" : `${f.recoveryH} h`)}
      </div>
      <div className="mt-3 text-xs">
        <div className="mb-1 font-semibold text-amber-200">Similar earlier events on this sensor (same retrieved window)</div>
        {data.sim.length ? data.sim.map((s, i) => (
          <button key={i} onClick={() => onPick(s.a)} className="mb-1 flex w-full items-center gap-2 rounded border border-[#3a2c1e] px-2 py-1 text-left hover:bg-[#2a2018]">
            <i className="h-2.5 w-2.5 rounded-sm" style={{ background: TYPE_COLOR[s.a.type] }} /><span className="w-24 capitalize">{typeLabel(s.a.type)}</span><span className="flex-1 truncate text-slate-400">{fmtT(s.a.start)} · {s.f.magnitude} µg/m³ · {s.a.hours} h</span><span className="font-mono text-amber-300">{Math.round(s.sim * 100)}% similar</span>
          </button>)) : <div className="text-slate-400">No comparable spike/drop events in this window.</div>}
        <p className="mt-1 text-[11px] text-slate-400">Similarity compares magnitude, duration and rise rate only. A similar shape does not mean the same cause. Memory is limited to the data fetched for this investigation, nothing is stored between runs.</p>
      </div>
      <div className="mt-3 text-xs">
        <div className="mb-1 font-semibold text-amber-200">Similar incidents you investigated before (any sensor, stored in this browser)</div>
        {past.length ? past.map(({ x, sim }) => (<div key={x.id} className="mb-1 flex items-center gap-2 rounded border border-[#3a2c1e] px-2 py-1"><span className="w-24 capitalize">{x.type}</span><span className="flex-1 truncate text-slate-300">{x.name} · {fmtT(x.start ?? 0).slice(0, 16)} · {x.fp!.magnitude} µg/m³ · {x.verdict?.replace("_", " ")}</span><span className="font-mono text-amber-300">{Math.round(sim * 100)}% similar</span></div>)) : <div className="text-slate-400">Nothing stored yet. Every finished investigation is remembered here so later ones can be compared with it.</div>}
      </div>
      <div className="mt-3 text-xs">
        <div className="mb-1 font-semibold text-amber-200">Incident leaderboard · most statistically unusual events in this network</div>
        <table className="w-full"><thead className="text-left text-amber-300/60"><tr><th>#</th><th>Sensor</th><th>When (UTC)</th><th>Type</th><th>|z|</th><th>Δ µg/m³</th></tr></thead>
          <tbody className="font-mono">{board.map((b, i) => (
            <tr key={i} onClick={() => b.target && onPick(b.a)} {...(b.target ? { tabIndex: 0, role: "button", "aria-label": `Inspect ${b.a.type} at ${fmtT(b.a.start)}`, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(b.a); } } } : {})} className={`border-t border-[#3a2c1e]/60 ${b.target ? "cursor-pointer hover:bg-[#2a2018]" : ""}`}><td>{i + 1}</td><td className="max-w-[130px] truncate font-sans">{b.target ? "★ " : ""}{b.name}</td><td>{fmtT(b.a.start).slice(5, 16)}</td><td className="font-sans capitalize">{b.a.type}</td><td>{b.a.stats.maxAbsZ}</td><td>{round(b.mag, 1)}</td></tr>))}</tbody></table>
        <p className="mt-1 text-[11px] text-slate-400">Ranked by modified z-score (statistical severity), not by health danger.</p>
      </div>
    </Panel>
  );
}

/* ---------- Sensor autopsy (deterministic) ---------- */
type Grade = "Good" | "Fair" | "Elevated" | "Mixed" | "Weak" | "Passed" | "Warning";
const GRADE_CLS: Record<string, string> = { Good: "text-emerald-300", Passed: "text-emerald-300", Fair: "text-amber-300", Mixed: "text-amber-300", Warning: "text-amber-300", Elevated: "text-red-300", Weak: "text-red-300" };

export function AutopsyPanel({ inv }: { inv: Investigation }) {
  const r = inv.reliability[0];
  const rows = useMemo(() => {
    const t = inv.series.target;
    const tm = new Map(t.map((x) => [x.t, x.v]));
    const corrs = inv.series.neighbors.map((n) => { const xs: number[] = [], ys: number[] = []; n.readings.forEach((q) => { const v = tm.get(q.t); if (v !== undefined) { xs.push(v); ys.push(q.v); } }); return pearson(xs, ys); }).filter((c) => Number.isFinite(c));
    const medCorr = corrs.length ? median(corrs) : NaN;
    const grid = t.every((x, i) => x.t % HOUR === 0 && (i === 0 || x.t > t[i - 1].t));
    const lastGap = (inv.range.to - (r.lastObs ?? 0)) / HOUR;
    const flat = inv.anomalies.filter((a) => a.type === "flatline");
    const out: { k: string; g: Grade; d: string }[] = [
      { k: "Reporting consistency", g: r.completeness >= 95 ? "Good" : r.completeness >= 85 ? "Fair" : "Elevated", d: `${r.completeness}% of expected hourly readings present` },
      { k: "Missing observations", g: r.gaps === 0 ? "Good" : r.gaps <= 3 && r.longestGapH <= 6 ? "Fair" : "Elevated", d: `${r.gaps} gap(s), longest ${r.longestGapH} h` },
      { k: "Flatline detection", g: flat.length === 0 ? "Passed" : "Warning", d: flat.length ? `${flat.length} run(s), longest ${Math.max(...flat.map((a) => a.hours))} h identical values` : "no run of ≥6 identical hourly values" },
      { k: "Sudden unexplained changes", g: r.jumps <= 3 ? "Good" : r.jumps <= 8 ? "Fair" : "Elevated", d: `${r.jumps} spike/drop event(s) in the window` },
      { k: "Zero / negative readings", g: r.zeroNeg === 0 ? "Passed" : "Warning", d: `${r.zeroNeg} run(s)` },
      { k: "Neighbour agreement", g: !Number.isFinite(medCorr) ? "Mixed" : medCorr >= 0.8 ? "Good" : medCorr >= 0.5 ? "Mixed" : "Weak", d: Number.isFinite(medCorr) ? `median hourly correlation with ${corrs.length} neighbours: r = ${medCorr.toFixed(2)}` : "not enough paired data" },
      { k: "Timestamp consistency", g: grid ? "Passed" : "Warning", d: grid ? "all timestamps on the UTC hour, strictly increasing, no duplicates" : "irregular or duplicate timestamps found" },
      { k: "Data freshness", g: lastGap <= 3 ? "Good" : lastGap <= 24 ? "Fair" : "Elevated", d: r.lastObs ? `last reading ${Math.max(0, Math.round(lastGap))} h before the end of the selected range` : "no readings" },
    ];
    return out;
  }, [inv, r]);
  const needs = rows.some((x) => x.g === "Elevated" || x.g === "Weak");
  return (
    <Panel title={`Sensor autopsy · ${inv.sensor.name.slice(0, 28)}`} right={<span className="rounded px-2 py-0.5 text-xs font-bold text-black" style={{ background: r.index >= 80 ? "#34d399" : r.index >= 60 ? "#fbbf24" : "#f87171" }}>Reliability {r.index}/100</span>}>
      <table className="w-full text-xs"><tbody>{rows.map((x) => (
        <tr key={x.k} className="border-t border-[#3a2c1e]/60"><td className="w-44 py-1">{x.k}</td><td className={`w-20 font-semibold ${GRADE_CLS[x.g]}`}>{x.g}</td><td className="text-slate-400">{x.d}</td></tr>))}</tbody></table>
      <p className="mt-2 text-xs"><b>Diagnostic conclusion:</b> <span className={needs ? "text-red-300" : "text-emerald-300"}>{needs ? "Needs review — at least one diagnostic is elevated or weak." : "No sensor-health concerns found in the retrieved data."}</span> <span className="text-slate-400">(rule-based, computed from the retrieved readings; not a calibration check)</span></p>
    </Panel>
  );
}

/* ---------- Wind (Open-Meteo, observed/modelled weather) ---------- */
interface Wind { t: number[]; spd: number[]; dir: number[] }
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export function WindBadge({ lat, lon, t, onset }: { lat: number; lon: number; t: number; onset: number | null }) {
  const [w, setW] = useState<Wind | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let dead = false;
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,wind_direction_10m&past_days=60&forecast_days=1&timezone=GMT&wind_speed_unit=kmh`)
      .then((r) => r.json()).then((j) => { if (!dead) setW({ t: j.hourly.time.map((x: string) => Date.parse(x + "Z")), spd: j.hourly.wind_speed_10m, dir: j.hourly.wind_direction_10m }); })
      .catch(() => !dead && setErr(true));
    return () => { dead = true; };
  }, [lat, lon]);
  if (err) return <span className="text-[11px] text-slate-400">wind unavailable</span>;
  if (!w) return <span className="text-[11px] text-slate-400">loading wind…</span>;
  const at = (ms: number) => w.t.indexOf(Math.floor(ms / HOUR) * HOUR);
  const i = at(t);
  if (i < 0) return <span className="text-[11px] text-slate-400">no wind data for this hour</span>;
  const d = w.dir[i];
  let shift = "";
  if (onset !== null) { const a = at(onset - 3 * HOUR), b = at(onset + 3 * HOUR); if (a >= 0 && b >= 0) { const diff = Math.abs(((w.dir[b] - w.dir[a] + 540) % 360) - 180); shift = diff >= 45 ? ` · wind direction shifted ${Math.round(diff)}° within ±3 h of onset` : ` · wind direction steady (${Math.round(diff)}°) around onset`; } }
  return (
    <span className="flex items-center gap-2 text-[11px] text-amber-100" title={`Open-Meteo 10 m wind from a WEATHER MODEL (not a station measurement). Direction is where the wind blows FROM. A coincident wind shift is context, not proof of a pollution source${shift}`}>
      <svg width="22" height="22" viewBox="-12 -12 24 24"><circle r="11" fill="none" stroke="#5a4026" /><g transform={`rotate(${d + 180})`}><path d="M0 -9 L4 4 L0 1 L-4 4 Z" fill="#f59e0b" /></g></svg>
      <span className="font-mono"><i className="mr-1 not-italic text-slate-400">model wind</i>{w.spd[i].toFixed(0)} km/h from {COMPASS[Math.round(d / 22.5) % 16]} ({Math.round(d)}°)</span><span className="hidden text-slate-400 xl:inline">{shift}</span>
    </span>
  );
}
