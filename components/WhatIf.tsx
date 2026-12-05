"use client";
import { useMemo, useState } from "react";
import type { Investigation } from "@/lib/pipeline";
import { detectAll, HOUR } from "@/lib/detect";
import { buildEvidence, pickPrimary, type NeighborData } from "@/lib/pipeline/evidence";
import { Panel, fmtT, typeLabel } from "./Dashboard";

const DEFAULTS = { z: 3.5, delta: 10, win: 48 };
const BAND_CLS = { Strong: "text-emerald-300", Moderate: "text-amber-300", Limited: "text-red-300" } as const;

/** Re-runs the deterministic detector + evidence builder in the browser on the ORIGINAL retrieved measurements. No LLM calls, no new data. */
export default function WhatIf({ inv }: { inv: Investigation }) {
  const [z, setZ] = useState(DEFAULTS.z);
  const [delta, setDelta] = useState(DEFAULTS.delta);
  const [win, setWin] = useState(DEFAULTS.win);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [dropReading, setDropReading] = useState(false);

  const sim = useMemo(() => {
    const opts = { zThreshold: z, minAbsDelta: delta, windowHours: win };
    let target = inv.series.target;
    const orig = inv.primary;
    if (dropReading && orig) target = target.filter((r) => !(r.t >= orig.start && r.t <= orig.end)); // "what if the suspicious readings were missing?"
    const anomalies = detectAll(target, opts);
    const neighbors: NeighborData[] = inv.series.neighbors.map((n, i) => ({ info: { sensorId: i, locationId: i, name: n.name, lat: n.lat, lon: n.lon, datetimeFirst: null, datetimeLast: null, distanceKm: n.distanceKm }, readings: n.readings, anomalies: detectAll(n.readings, opts) })).filter((_, i) => !off.has(i));
    const primary = pickPrimary(anomalies, inv.range.from, inv.range.to);
    const histFrom = Math.min(inv.range.from, inv.range.to - 30 * 24 * HOUR); // same span the pipeline used
    const spanH = Math.round((inv.range.to - histFrom) / HOUR) + 1;
    const ev = primary && target.length >= 24 ? buildEvidence(target, neighbors, primary, spanH) : null;
    return { anomalies, primary, ev, nCount: neighbors.length };
  }, [inv, z, delta, win, off, dropReading]);

  const changed = z !== DEFAULTS.z || delta !== DEFAULTS.delta || win !== DEFAULTS.win || off.size > 0 || dropReading;
  const o = inv.strength;
  const s = sim.ev?.strength;
  const row = (label: string, a: string, b: string) => (<tr className="border-t border-[#3a2c1e]/60"><td className="py-1 text-slate-400">{label}</td><td className="font-mono">{a}</td><td className={`font-mono ${a !== b && changed ? "text-amber-300" : ""}`}>{b}</td></tr>);
  const slider = (label: string, v: number, set: (n: number) => void, min: number, max: number, step: number) => (
    <label className="block text-xs text-amber-200/80">{label}: <b className="font-mono text-amber-100">{v}</b>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => set(Number(e.target.value))} className="w-full accent-amber-500" /></label>
  );

  return (
    <Panel title="What-If simulator · challenge the conclusion" right={<button className="text-[11px] text-amber-300 underline disabled:opacity-30" disabled={!changed} onClick={() => { setZ(DEFAULTS.z); setDelta(DEFAULTS.delta); setWin(DEFAULTS.win); setOff(new Set()); setDropReading(false); }}>reset to original</button>}>
      <div className={`mb-2 rounded-md px-2 py-1 text-[11px] ${changed ? "bg-amber-500/15 text-amber-200" : "bg-black/20 text-slate-400"}`}>
        {changed ? "⚠ SIMULATION — recalculated from the same retrieved measurements with different assumptions. The original observations and the LLM verdict are unchanged." : "Change an assumption below to recalculate the detector and evidence strength. Deterministic; no new data and no extra LLM calls."}
      </div>
      <div className="grid gap-4 md:grid-cols-[260px_1fr]">
        <div className="space-y-3">
          {slider("z-score threshold", z, setZ, 2, 8, 0.5)}
          {slider("min deviation (µg/m³)", delta, setDelta, 2, 30, 1)}
          {slider("baseline window (h)", win, setWin, 12, 168, 12)}
          <label className="flex items-center gap-2 text-xs text-amber-200/80"><input type="checkbox" checked={dropReading} onChange={(e) => setDropReading(e.target.checked)} className="accent-amber-500" />What if the suspicious readings were missing?</label>
          <div>
            <div className="mb-1 text-xs text-amber-200/80">Exclude neighbours</div>
            {inv.series.neighbors.map((n, i) => (
              <label key={i} className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={off.has(i)} onChange={() => setOff((p) => { const q = new Set(p); q.has(i) ? q.delete(i) : q.add(i); return q; })} className="accent-amber-500" /><span className="truncate">{n.name.slice(0, 26)} · {n.distanceKm.toFixed(1)} km</span></label>
            ))}
          </div>
        </div>
        <div>
          <table className="w-full text-xs">
            <thead className="text-left text-amber-300/70"><tr><th></th><th>Original</th><th>Simulated</th></tr></thead>
            <tbody>
              {row("Anomalies detected (30 d)", String(inv.anomalies.length), String(sim.anomalies.length))}
              {row("Primary anomaly", inv.primary ? `${typeLabel(inv.primary.type)} ${fmtT(inv.primary.start).slice(5, 16)}` : "none", sim.primary ? `${typeLabel(sim.primary.type)} ${fmtT(sim.primary.start).slice(5, 16)}` : "none")}
              {row("Neighbours used", String(inv.series.neighbors.length), String(sim.nCount))}
              {row("Neighbours moving same direction", String(inv.metrics?.["neighbors.same_direction_count"] ?? "–"), String(sim.ev?.metrics["neighbors.same_direction_count"] ?? "–"))}
              {row("Evidence strength", o ? `${o.band} (${o.overall.toFixed(2)})` : "–", s ? `${s.band} (${s.overall.toFixed(2)})` : "no anomaly")}
            </tbody>
          </table>
          {s && (
            <div className="mt-3 grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {s.components.map((c, i) => { const oc = o?.components[i]?.value ?? null; return (
                <div key={c.key} className="text-[11px]"><div className="flex justify-between text-slate-300"><span>{c.label}</span><span className="font-mono">{oc === null ? "n/a" : oc.toFixed(2)} → <b className={c.value !== oc && changed ? "text-amber-300" : ""}>{c.value === null ? "n/a" : c.value.toFixed(2)}</b></span></div>
                  <div className="h-1.5 rounded bg-[#14100c]"><div className="h-1.5 rounded bg-amber-500" style={{ width: `${(c.value ?? 0) * 100}%` }} /></div></div>); })}
            </div>
          )}
          {changed && s && o && <p className="mt-3 text-xs text-slate-300">Under these assumptions the evidence strength is <b className={BAND_CLS[s.band]}>{s.band}</b> (was <b className={BAND_CLS[o.band]}>{o.band}</b>). {s.band === o.band ? "The conclusion is robust to this change." : "The conclusion is sensitive to this assumption."}</p>}
          {changed && !s && <p className="mt-3 text-xs text-amber-200">With these assumptions no anomaly is detected in the selected range: the original finding depends on the detection settings.</p>}
        </div>
      </div>
    </Panel>
  );
}
