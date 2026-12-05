"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Investigation } from "@/lib/pipeline";
import type { Anomaly } from "@/lib/types";
import { mad, median } from "@/lib/detect/stats";

const HOUR = 3600_000;
export const TYPE_COLOR: Record<string, string> = { spike: "#ef4444", drop: "#f59e0b", flatline: "#a855f7", gap: "#94a3b8", zero_or_negative: "#22d3ee" };
export const typeLabel = (t: string) => t.replace("_or_", "/").replace("_", " ");
export const fmtT = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

/** US EPA PM2.5 (24h) AQI breakpoints, µg/m³. */
export function pm25Color(v?: number) {
  if (v === undefined) return "#475569";
  return v <= 9 ? "#22c55e" : v <= 35.4 ? "#eab308" : v <= 55.4 ? "#f97316" : v <= 150.4 ? "#ef4444" : "#a855f7";
}

export function Panel({ title, right, children, className = "" }: { title?: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-[#3a2c1e] bg-[#1e1812]/90 p-3 backdrop-blur ${className}`}>
      {(title || right) && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300/70">{title}</h3>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, sub, color }: { label: string; value: string; sub?: string; color: string }) {
  return (
    <div className="rounded-lg p-3 text-black" style={{ background: color }}>
      <div className="text-[11px] font-semibold uppercase opacity-75">{label}</div>
      <div className="text-2xl font-bold leading-tight">{value}</div>
      {sub && <div className="text-[11px] opacity-70">{sub}</div>}
    </div>
  );
}

interface Sensor { name: string; lat: number; lon: number; target: boolean; byHour: Map<number, number>; med: number; madv: number }
const withStats = (name: string, lat: number, lon: number, target: boolean, readings: { t: number; v: number }[]): Sensor => { const vs = readings.map((r) => r.v); const med = median(vs); return { name, lat, lon, target, byHour: new Map(readings.map((r) => [r.t, r.v])), med, madv: mad(vs, med) }; };
/** Same thresholds as the detector: modified z >= 3.5 and |delta| >= 10 µg/m3 vs the sensor's own median. */
const isUnusual = (s: Sensor, v?: number) => v !== undefined && Math.abs((0.6745 * (v - s.med)) / Math.max(s.madv, 1)) >= 3.5 && Math.abs(v - s.med) >= 10;
const sensorsOf = (inv: Investigation): Sensor[] => [
  withStats(inv.sensor.name, inv.sensor.lat, inv.sensor.lon, true, inv.series.target),
  ...inv.series.neighbors.map((n) => withStats(n.name, n.lat, n.lon, false, n.readings)),
];
/** Latest reading at or before t (within 3 h), else undefined (sensor not reporting). */
function valueAt(s: Sensor, t: number) {
  const h = Math.floor(t / HOUR) * HOUR;
  for (let k = 0; k <= 3; k++) { const v = s.byHour.get(h - k * HOUR); if (v !== undefined) return v; }
  return undefined;
}
function hexagon(lat: number, lon: number, rM: number) {
  const dLat = rM / 111320, dLon = rM / (111320 * Math.cos((lat * Math.PI) / 180));
  const ring = Array.from({ length: 13 }, (_, i) => { const a = (i / 12) * Math.PI * 2; return [lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]; });
  return [ring];
}
const M_PER_UG = 18;

export function SensorMap3D({ inv, t }: { inv: Investigation; t: number }) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<{ update: (t: number) => void; fly: () => void; tilt: () => void; spin: () => void } | null>(null);
  const sensors = useMemo(() => sensorsOf(inv), [inv]);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!el.current) return;
    let map: import("maplibre-gl").Map | undefined;
    let dead = false;
    (async () => {
      const ml = await import("maplibre-gl");
      if (dead) return;
      ml.setWorkerUrl("/maplibre-gl-worker.mjs"); // served from /public: Next bundling breaks the default blob worker
      map = new ml.Map({ container: el.current!, style: "https://tiles.openfreemap.org/styles/liberty", center: [inv.sensor.lon, inv.sensor.lat], zoom: 14.2, pitch: 62, bearing: -25, attributionControl: { compact: true } });
      map.addControl(new ml.NavigationControl({ visualizePitch: true }), "top-right");
      const build = (t: number) => ({
        type: "FeatureCollection" as const,
        features: sensors.map((s) => { const v = valueAt(s, t); return { type: "Feature" as const, properties: { color: pm25Color(v), height: v === undefined ? 6 : Math.max(v, 1) * M_PER_UG }, geometry: { type: "Polygon" as const, coordinates: hexagon(s.lat, s.lon, s.target ? 140 : 100) } }; }),
      });
      const chips = sensors.map((s) => {
        const d = document.createElement("div");
        d.style.cssText = "pointer-events:none;font:600 11px system-ui;color:#fff;background:rgba(6,18,28,.85);border:1px solid #5a4026;border-radius:6px;padding:2px 6px;white-space:nowrap;text-align:center;transform:translateY(-6px)";
        return { d, s };
      });
      const paint = (t: number) => chips.forEach(({ d, s }) => { const v = valueAt(s, t); const u = isUnusual(s, v); d.innerHTML = `<span style="opacity:.7">${s.target ? "★ " : ""}${s.name.slice(0, 18)}</span><br><span style="color:${pm25Color(v)}">${u ? "⚠ " : ""}${v === undefined ? "no data" : v.toFixed(1) + " µg/m³"}</span>`; d.style.borderColor = u ? "#ef4444" : s.target ? "#fff" : "#5a4026"; d.style.boxShadow = u ? "0 0 14px #ef4444" : "none"; });
      const bounds = new ml.LngLatBounds();
      sensors.forEach((s) => bounds.extend([s.lon, s.lat]));
      const fit = () => { map!.fitBounds(bounds, { padding: 90, maxZoom: 15.2, duration: 0 }); map!.easeTo({ pitch: 62, bearing: -25, duration: 1400 }); };
      map.on("load", () => {
        map!.addSource("sensors", { type: "geojson", data: build(tRef.current) });
        map!.addLayer({ id: "sensor-columns", type: "fill-extrusion", source: "sensors", paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-height": ["get", "height"], "fill-extrusion-base": 0, "fill-extrusion-opacity": 0.92, "fill-extrusion-height-transition": { duration: 250 } } as never });
        chips.forEach(({ d, s }) => new ml.Marker({ element: d, anchor: "bottom", offset: [0, -4] }).setLngLat([s.lon, s.lat]).addTo(map!));
        paint(tRef.current);
        if (sensors.length > 1) fit();
      });
      let spinning = false;
      const spin = () => { if (!spinning || !map) return; map.rotateTo((map.getBearing() + 0.35) % 360, { duration: 0 }); requestAnimationFrame(spin); };
      api.current = {
        update: (t) => { const src = map?.getSource("sensors") as import("maplibre-gl").GeoJSONSource | undefined; if (src) { src.setData(build(t)); paint(t); } },
        fly: () => map!.flyTo({ center: [inv.sensor.lon, inv.sensor.lat], zoom: 16, pitch: 65, bearing: map!.getBearing() + 30, duration: 1800 }),
        tilt: () => map!.easeTo({ pitch: map!.getPitch() > 20 ? 0 : 62, duration: 700 }),
        spin: () => { spinning = !spinning; if (spinning) spin(); },
      };
      void fit;
    })();
    return () => { dead = true; api.current = null; map?.remove(); };
  }, [inv, sensors]);

  useEffect(() => { api.current?.update(t); }, [t]);

  const btn = "rounded-md border border-[#5a4026] bg-[#14100c]/85 px-2 py-1 text-[11px] text-amber-100 hover:bg-[#2a2018]";
  return (
    <div className="relative">
      <div ref={el} className="h-[480px] w-full overflow-hidden rounded-lg" />
      <div className="absolute left-2 top-2 flex gap-1.5">
        <button className={btn} onClick={() => api.current?.fly()}>◎ Fly to target</button>
        <button className={btn} onClick={() => api.current?.tilt()}>⬍ Tilt</button>
        <button className={btn} onClick={() => api.current?.spin()}>⟳ Orbit</button>
      </div>
      <div className="absolute bottom-2 left-2 rounded-md bg-[#14100c]/85 p-2 text-[10px] text-amber-100">
        <div className="mb-1 font-semibold">Column height & color = PM2.5 at selected hour · red glow ⚠ = unusual for that sensor</div>
        {[["≤9", "#22c55e"], ["≤35", "#eab308"], ["≤55", "#f97316"], ["≤150", "#ef4444"], [">150", "#a855f7"], ["no data", "#475569"]].map(([l, c]) => (
          <span key={l} className="mr-2 inline-flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm" style={{ background: c }} />{l}</span>
        ))}
      </div>
    </div>
  );
}

export function TimeBar({ min, max, t, setT, playing, setPlaying, anomalies, onReplay, speed = 1, setSpeed }: { min: number; max: number; t: number; setT: (t: number) => void; playing: boolean; setPlaying: (p: boolean) => void; anomalies: Anomaly[]; onReplay?: () => void; speed?: number; setSpeed?: (n: number) => void }) {
  const pct = (x: number) => ((x - min) / Math.max(1, max - min)) * 100;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
      <button aria-label={playing ? "Pause replay" : "Play replay"} onClick={() => setPlaying(!playing)} className="h-9 w-9 shrink-0 rounded-full bg-amber-500 font-bold text-black">{playing ? "❚❚" : "▶"}</button>
      <div className="relative min-w-[180px] flex-1 basis-full sm:basis-0">
        <div className="pointer-events-none absolute -top-1 left-0 right-0 h-2">
          {anomalies.map((a, i) => (<i key={i} className="absolute top-0 h-2 w-[3px] rounded" style={{ left: `${pct(a.start)}%`, background: TYPE_COLOR[a.type] }} />))}
        </div>
        <input type="range" aria-label="Time cursor: scrub the sensor network through time" min={min} max={max} step={HOUR} value={t} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)); }} className="mt-2 w-full accent-amber-500" />
      </div>
      {setSpeed && <div className="flex shrink-0 overflow-hidden rounded-md border border-[#5a4026] text-[11px]">{[1, 2, 5, 10].map((s) => <button key={s} onClick={() => setSpeed(s)} className={`px-2.5 py-1.5 ${speed === s ? "bg-amber-500 font-bold text-black" : "hover:bg-[#2a2018]"}`}>{s}x</button>)}</div>}
      {onReplay && <button onClick={onReplay} className="shrink-0 rounded-md border border-amber-400/60 bg-amber-400/10 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-400/20">⏵ Replay incident</button>}
      <div className="shrink-0 text-right font-mono text-xs text-amber-100 sm:w-44">{fmtT(t)}</div>
    </div>
  );
}

export function AnomalyList({ inv, onPick, active }: { inv: Investigation; onPick: (a: Anomaly) => void; active: Anomaly | null }) {
  const [f, setF] = useState<string>("all");
  const [onlyRange, setOnlyRange] = useState(false);
  const inRange = (a: Anomaly) => a.end >= inv.range.from && a.start <= inv.range.to;
  const types = [...new Set(inv.anomalies.map((a) => a.type))];
  const sorted = [...inv.anomalies].filter((a) => (f === "all" || a.type === f) && (!onlyRange || inRange(a))).sort((a, b) => Number(inRange(b)) - Number(inRange(a)) || b.start - a.start);
  return (
    <div>
    <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
      {["all", ...types].map((t) => <button key={t} aria-pressed={f === t} onClick={() => setF(t)} className={`rounded-full border px-2.5 py-1 capitalize ${f === t ? "border-amber-400 bg-amber-500/20 text-amber-200" : "border-[#5a4026] text-slate-300 hover:bg-[#2a2018]"}`}>{t === "all" ? "all" : typeLabel(t)}</button>)}
      <label className="ml-auto flex items-center gap-1 text-slate-300"><input type="checkbox" checked={onlyRange} onChange={(e) => setOnlyRange(e.target.checked)} className="accent-amber-500" />in selected range only</label>
    </div>
    <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
      {sorted.length === 0 && <div className="text-xs text-slate-400">No anomalies match this filter.</div>}
      {sorted.map((a, i) => (
        <button key={i} onClick={() => onPick(a)} className={`flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs hover:bg-[#2a2018] ${a === active ? "border-amber-400 bg-[#2a2018]" : "border-[#3a2c1e]"}`}>
          <i className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: TYPE_COLOR[a.type] }} />
          <span className="w-20 shrink-0 font-semibold capitalize">{typeLabel(a.type)}</span>
          <span className="flex-1 truncate text-amber-200/70">{fmtT(a.start)} · {a.hours} h</span>
          {inRange(a) && <span className="rounded bg-amber-500/20 px-1.5 text-[10px] text-emerald-300">in range</span>}
          {a === inv.primary && <span className="rounded bg-amber-400/20 px-1.5 text-[10px] text-amber-300">investigated</span>}
        </button>
      ))}
    </div>
    </div>
  );
}

export function AnomalyCharts({ inv }: { inv: Investigation }) {
  const counts = Object.keys(TYPE_COLOR).map((k) => ({ name: typeLabel(k), key: k, value: inv.anomalies.filter((a) => a.type === k).length })).filter((d) => d.value > 0);
  const tip = { background: "#1e1812", border: "1px solid #3a2c1e", color: "#e6f6ff" };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Panel title="Anomalies by type (30 d)"><div className="h-40"><ResponsiveContainer><BarChart data={counts}><XAxis dataKey="name" stroke="#fcd9a0" fontSize={10} /><YAxis stroke="#fcd9a0" fontSize={10} allowDecimals={false} width={24} /><Tooltip contentStyle={tip} cursor={{ fill: "#ffffff10" }} /><Bar dataKey="value" isAnimationActive={false}>{counts.map((d) => <Cell key={d.key} fill={TYPE_COLOR[d.key]} />)}</Bar></BarChart></ResponsiveContainer></div></Panel>
      <Panel title="Share of anomalies"><div className="h-40"><ResponsiveContainer><PieChart><Pie data={counts} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="85%" isAnimationActive={false}>{counts.map((d) => <Cell key={d.key} fill={TYPE_COLOR[d.key]} stroke="none" />)}</Pie><Tooltip contentStyle={tip} /></PieChart></ResponsiveContainer></div></Panel>
    </div>
  );
}
