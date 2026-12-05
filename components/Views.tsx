"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Investigation } from "@/lib/pipeline";
import type { Anomaly, Reading, SensorInfo } from "@/lib/types";
import { median, percentile, pearson, round } from "@/lib/detect/stats";
import { Panel, TYPE_COLOR, fmtT, pm25Color, typeLabel } from "./Dashboard";
import type { Reliability } from "@/lib/pipeline/evidence";

const HOUR = 3600_000;
type PointFeature = { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: Record<string, unknown> };
export interface Station { sensorId: number; locationId: number; name: string; lat: number; lon: number }
const input = "rounded-md border border-[#3a2c1e] bg-[#14100c] p-2 text-sm text-white placeholder:text-slate-400";
const btn = "rounded-md border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-400/20 disabled:opacity-40";

async function newMap(el: HTMLElement, center: [number, number], zoom: number) {
  const ml = await import("maplibre-gl");
  ml.setWorkerUrl("/maplibre-gl-worker.mjs");
  const map = new ml.Map({ container: el, style: "https://tiles.openfreemap.org/styles/liberty", center, zoom, attributionControl: { compact: true } });
  map.addControl(new ml.NavigationControl(), "top-right");
  return { ml, map };
}
async function geocode(q: string) {
  const g = await fetch("/api/geocode?q=" + encodeURIComponent(q)).then((r) => r.json());
  if (g.error) throw new Error(g.error);
  return g.places[0] as { label: string; lat: number; lon: number };
}
const km = (aLat: number, aLon: number, bLat: number, bLon: number) => { const r = (d: number) => (d * Math.PI) / 180; const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLon - aLon) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };

/* ================= 1. GLOBAL RADAR ================= */
export function RadarView({ onInvestigate }: { onInvestigate: (s: Station) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<{ fly: (lat: number, lon: number) => void } | null>(null);
  const cb = useRef(onInvestigate); cb.current = onInvestigate;
  const [q, setQ] = useState(""); const [msg, setMsg] = useState("Zoom in to level 5+ (or search a city) to load stations."); const [count, setCount] = useState(0); const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!el.current) return;
    let dead = false; let map: import("maplibre-gl").Map | undefined;
    const store = new Map<number, PointFeature>();
    (async () => {
      const { ml, map: m } = await newMap(el.current!, [10, 30], 1.5);
      if (dead) { m.remove(); return; }
      map = m;
      m.on("load", () => {
        m.addSource("st", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({ id: "st", type: "circle", source: "st", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 3, 10, 7], "circle-color": ["case", ["<", ["get", "ageH"], 24], "#22c55e", "#f59e0b"], "circle-stroke-color": "#fff", "circle-stroke-width": 1 } });
        m.on("click", "st", (e) => {
          const f = e.features?.[0]; if (!f) return;
          const p = f.properties as Record<string, string | number>;
          const div = document.createElement("div"); div.style.cssText = "font:12px system-ui;color:#111;max-width:200px";
          div.innerHTML = `<b>${String(p.name).replace(/</g, "&lt;")}</b><br>${p.provider ?? ""} · ${String(p.monitor) === "true" ? "regulatory monitor" : "other sensor"}<br>last data ${Number(p.ageH).toFixed(0)} h ago<br>`;
          const b = document.createElement("button"); b.textContent = "Investigate this station →"; b.style.cssText = "margin-top:6px;background:#f59e0b;border:0;border-radius:6px;padding:4px 8px;font-weight:700;cursor:pointer";
          b.onclick = () => cb.current({ sensorId: Number(p.sensorId), locationId: Number(p.locationId), name: String(p.name), lat: Number(p.lat), lon: Number(p.lon) });
          div.appendChild(b);
          new ml.Popup().setLngLat((f.geometry as unknown as { coordinates: [number, number] }).coordinates).setDOMContent(div).addTo(m);
        });
        m.on("mouseenter", "st", () => (m.getCanvas().style.cursor = "pointer")); m.on("mouseleave", "st", () => (m.getCanvas().style.cursor = ""));
      });
      const load = async () => {
        if (m.getZoom() < 5) { setMsg("Zoom in to level 5+ (or search a city) to load stations."); return; }
        const b = m.getBounds(); setBusy(true);
        const d = await fetch(`/api/radar?bbox=${b.getWest()},${b.getSouth()},${b.getEast()},${b.getNorth()}`).then((r) => r.json()).catch(() => ({ error: "network error" }));
        setBusy(false);
        if (d.error) { setMsg(d.error); return; }
        for (const s of d.stations) store.set(s.sensorId, { type: "Feature", geometry: { type: "Point", coordinates: [s.lon, s.lat] }, properties: { ...s, ageH: (Date.now() - Date.parse(s.last)) / HOUR } });
        (m.getSource("st") as import("maplibre-gl").GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [...store.values()] });
        setCount(store.size); setMsg(`${store.size} active PM2.5 stations loaded${d.clamped ? " (view clamped to a 6° box)" : ""}. Click one to investigate it.`);
      };
      m.on("moveend", load);
      api.current = { fly: (lat, lon) => m.flyTo({ center: [lon, lat], zoom: 9, duration: 1800 }) };
    })();
    return () => { dead = true; api.current = null; map?.remove(); };
  }, []);

  return (
    <Panel title="Global radar · active PM2.5 monitoring stations (OpenAQ)">
      <form className="mb-2 flex flex-wrap items-center gap-2" onSubmit={async (e) => { e.preventDefault(); try { const p = await geocode(q); api.current?.fly(p.lat, p.lon); setMsg(`Flying to ${p.label}…`); } catch (x) { setMsg(x instanceof Error ? x.message : String(x)); } }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a city, e.g. Delhi, Berlin, Lagos" className={`${input} min-w-[260px] flex-1`} /><button className={btn}>Go</button>
        <span className="text-xs text-slate-400">{busy ? "loading…" : msg}</span>
      </form>
      <div className="relative"><div ref={el} className="h-[560px] w-full overflow-hidden rounded-lg" />
        <div className="absolute bottom-2 left-2 rounded-md bg-[#14100c]/90 p-2 text-[10px] text-amber-100"><i className="mr-1 inline-block h-2 w-2 rounded-full bg-[#22c55e]" />reported within 24 h <i className="ml-2 mr-1 inline-block h-2 w-2 rounded-full bg-[#f59e0b]" />within 3 days · {count} loaded</div></div>
      <p className="mt-1 text-[11px] text-slate-400">Only stations OpenAQ lists as having reported in the last 3 days. Coverage varies a lot by country; an empty region means no listed stations, not clean air.</p>
    </Panel>
  );
}

/* ================= 2 + 6. NETWORK: LIVE FEED + HOTSPOTS ================= */
interface Row { sensorId: number; locationId: number; name: string; lat: number; lon: number; distanceKm: number; latest: number; latestT: number; mean24: number; anomalies: Anomaly[] }
interface Hotspot { lat: number; lon: number; radiusKm: number; mean: number; members: Row[] }

function hotspotsOf(rows: Row[]): { spots: Hotspot[]; threshold: number } {
  const vals = rows.map((r) => r.latest);
  if (vals.length < 4) return { spots: [], threshold: NaN };
  const threshold = Math.max(percentile(vals, 0.75), 1.5 * median(vals), 12);
  const hot = rows.filter((r) => r.latest >= threshold);
  const parent = hot.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < hot.length; i++) for (let j = i + 1; j < hot.length; j++) if (km(hot[i].lat, hot[i].lon, hot[j].lat, hot[j].lon) <= 4) parent[find(i)] = find(j);
  const groups = new Map<number, Row[]>();
  hot.forEach((r, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), r]));
  const spots = [...groups.values()].filter((g) => g.length >= 2).map((g) => {
    const lat = g.reduce((s, r) => s + r.lat, 0) / g.length, lon = g.reduce((s, r) => s + r.lon, 0) / g.length;
    return { lat, lon, radiusKm: Math.max(...g.map((r) => km(lat, lon, r.lat, r.lon))) + 0.6, mean: g.reduce((s, r) => s + r.latest, 0) / g.length, members: g };
  }).sort((a, b) => b.mean - a.mean);
  return { spots, threshold };
}
const circle = (lat: number, lon: number, rKm: number) => { const pts = Array.from({ length: 49 }, (_, i) => { const a = (i / 48) * Math.PI * 2; return [lon + (Math.cos(a) * rKm) / (111.32 * Math.cos((lat * Math.PI) / 180)), lat + (Math.sin(a) * rKm) / 110.57]; }); return [pts]; };

export function NetworkView({ center, onInvestigate }: { center: { lat: number; lon: number; label: string }; onInvestigate: (s: Station) => void }) {
  const [data, setData] = useState<{ fetchedAt: number; rows: Row[] } | null>(null);
  const [err, setErr] = useState(""); const [loading, setLoading] = useState(false); const [every, setEvery] = useState(0);
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<((rows: Row[], spots: Hotspot[]) => void) | null>(null);

  const load = async () => { setLoading(true); setErr(""); const d = await fetch(`/api/network?lat=${center.lat}&lon=${center.lon}&n=24`).then((r) => r.json()).catch(() => ({ error: "network error" })); setLoading(false); if (d.error) setErr(d.error); else setData(d); };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [center.lat, center.lon]);
  useEffect(() => { if (!every) return; const id = setInterval(load, every * 60_000); return () => clearInterval(id); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [every, center.lat, center.lon]);

  const { spots, threshold } = useMemo(() => (data ? hotspotsOf(data.rows) : { spots: [] as Hotspot[], threshold: NaN }), [data]);
  const feed = useMemo(() => (data ? data.rows.flatMap((r) => r.anomalies.map((a) => ({ r, a }))).sort((x, y) => y.a.end - x.a.end || (y.a.stats.maxAbsZ ?? 0) - (x.a.stats.maxAbsZ ?? 0)).slice(0, 24) : []), [data]);

  useEffect(() => {
    if (!el.current) return;
    let dead = false; let map: import("maplibre-gl").Map | undefined; let ready = false; let pending: [Row[], Hotspot[]] | null = null;
    (async () => {
      const { ml, map: m } = await newMap(el.current!, [center.lon, center.lat], 10);
      if (dead) { m.remove(); return; }
      map = m;
      const apply = (rows: Row[], sp: Hotspot[]) => {
        (m.getSource("rows") as import("maplibre-gl").GeoJSONSource).setData({ type: "FeatureCollection", features: rows.map((r) => ({ type: "Feature", properties: { color: pm25Color(r.latest), name: r.name, v: r.latest }, geometry: { type: "Point", coordinates: [r.lon, r.lat] } })) });
        (m.getSource("spots") as import("maplibre-gl").GeoJSONSource).setData({ type: "FeatureCollection", features: sp.map((h) => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: circle(h.lat, h.lon, h.radiusKm) } })) });
        if (rows.length) { const b = new ml.LngLatBounds(); rows.forEach((r) => b.extend([r.lon, r.lat])); m.fitBounds(b, { padding: 50, maxZoom: 12, duration: 600 }); }
      };
      m.on("load", () => {
        m.addSource("spots", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({ id: "spots-f", type: "fill", source: "spots", paint: { "fill-color": "#ef4444", "fill-opacity": 0.18 } });
        m.addLayer({ id: "spots-l", type: "line", source: "spots", paint: { "line-color": "#ef4444", "line-width": 2, "line-dasharray": [2, 2] } });
        m.addSource("rows", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        m.addLayer({ id: "rows", type: "circle", source: "rows", paint: { "circle-radius": 8, "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });
        m.on("click", "rows", (e) => { const p = e.features?.[0]?.properties; if (p) new ml.Popup().setLngLat(e.lngLat).setText(`${p.name}: ${Number(p.v).toFixed(1)} µg/m³ (latest)`).addTo(m); });
        ready = true; if (pending) apply(...pending);
      });
      api.current = (rows, sp) => (ready ? apply(rows, sp) : (pending = [rows, sp]));
    })();
    return () => { dead = true; api.current = null; map?.remove(); };
  }, [center.lat, center.lon]);
  useEffect(() => { if (data) api.current?.(data.rows, spots); }, [data, spots]);

  return (
    <div className="space-y-3">
      <Panel title={`Network snapshot · ${center.label}`} right={<div className="flex items-center gap-2 text-xs text-slate-400">auto-refresh<select value={every} onChange={(e) => setEvery(Number(e.target.value))} className={`${input} p-1 text-xs`}><option value={0}>off</option><option value={1}>1 min</option><option value={5}>5 min</option><option value={15}>15 min</option></select><button className={btn + " py-1"} onClick={load} disabled={loading}>{loading ? "…" : "Refresh"}</button></div>}>
        {err && <div className="mb-2 text-sm text-red-300">{err}</div>}
        <div ref={el} className="h-[420px] w-full overflow-hidden rounded-lg" />
        <p className="mt-1 text-[11px] text-slate-400">{data ? `${data.rows.length} nearest stations · latest reading per station, last 72 h analysed · fetched ${new Date(data.fetchedAt).toISOString().slice(11, 16)} UTC (OpenAQ data is hourly and can lag).` : "loading…"} Circles are actual station readings. Nothing is interpolated between stations. Red dashed rings only outline stations that are elevated together.</p>
      </Panel>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Pollution hotspots · clusters of elevated stations">
          <p className="mb-2 text-xs text-slate-400">Elevated = latest reading ≥ {Number.isFinite(threshold) ? threshold.toFixed(1) : "–"} µg/m³ (the larger of the network 75th percentile, 1.5× the network median, and 12). Hotspot = 2+ elevated stations within 4 km of each other.</p>
          {spots.length ? spots.map((h, i) => (
            <div key={i} className="mb-2 rounded-md border border-[#3a2c1e] bg-black/20 p-2 text-xs"><div className="font-semibold text-red-300">Hotspot {i + 1} · mean {h.mean.toFixed(1)} µg/m³ · {h.members.length} stations · radius ≈ {h.radiusKm.toFixed(1)} km</div>
              {h.members.map((m) => <div key={m.sensorId} className="flex justify-between"><span>{m.name}</span><span className="font-mono" style={{ color: pm25Color(m.latest) }}>{m.latest.toFixed(1)}</span></div>)}</div>)) : <div className="text-sm text-slate-400">No cluster of elevated stations right now.</div>}
          <p className="text-[11px] text-slate-400">A cluster says where readings are high together, not what is causing it.</p>
        </Panel>
        <Panel title="Live anomaly feed · rule-based detections, last 72 h">
          <div className="max-h-[360px] space-y-1 overflow-y-auto pr-1">
            {feed.length ? feed.map(({ r, a }, i) => (
              <div key={i} className="flex items-center gap-2 rounded border border-[#3a2c1e] px-2 py-1.5 text-xs"><i className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: TYPE_COLOR[a.type] }} />
                <div className="min-w-0 flex-1"><div className="truncate"><b className="capitalize">{typeLabel(a.type)}</b> · {r.name}</div><div className="text-slate-400">{fmtT(a.start).slice(5)} · {a.hours} h{a.stats.maxAbsZ ? ` · |z| ${a.stats.maxAbsZ}` : ""} · <span className="text-slate-400">not yet agent-investigated</span></div></div>
                <button className={btn + " py-1 text-[11px]"} onClick={() => onInvestigate(r)}>Investigate</button></div>)) : <div className="text-sm text-slate-400">{data ? "No anomalies in the last 72 h across these stations." : "loading…"}</div>}
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* ================= 3. COMPARE LOCATIONS ================= */
interface Ser { readings: Reading[]; anomalies: Anomaly[]; reliability: Reliability }
const stat = (rs: Reading[]) => { const v = rs.map((r) => r.v); return { mean: v.reduce((a, b) => a + b, 0) / Math.max(1, v.length), median: median(v), p95: percentile(v, 0.95), max: Math.max(...v) }; };

export function CompareView({ sensors, initial }: { sensors: SensorInfo[]; initial: string }) {
  const [aId, setAId] = useState(initial); const [bList, setBList] = useState(sensors); const [bId, setBId] = useState(String(sensors[1]?.sensorId ?? ""));
  const [q, setQ] = useState(""); const [data, setData] = useState<{ a: Ser; b: Ser; an: string; bn: string } | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  useEffect(() => setAId(initial), [initial]);
  const nameOf = (id: string, list: SensorInfo[]) => list.find((s) => String(s.sensorId) === id)?.name ?? id;
  async function searchB(e: React.FormEvent) { e.preventDefault(); try { const p = await geocode(q); const d = await fetch(`/api/sensors?lat=${p.lat}&lon=${p.lon}&label=${encodeURIComponent(p.label)}`).then((r) => r.json()); if (!d.sensors?.length) throw new Error("no sensors near " + p.label); setBList(d.sensors); setBId(String(d.sensors[0].sensorId)); setErr(""); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); } }
  async function run() {
    setBusy(true); setErr("");
    const get = (id: string, name: string) => fetch(`/api/series?sensorId=${id}&name=${encodeURIComponent(name)}`).then((r) => r.json());
    const [a, b] = await Promise.all([get(aId, nameOf(aId, sensors)), get(bId, nameOf(bId, bList))]);
    setBusy(false);
    if (a.error || b.error) return setErr(a.error ?? b.error);
    setData({ a, b, an: nameOf(aId, sensors), bn: nameOf(bId, bList) });
  }
  const view = useMemo(() => {
    if (!data) return null;
    const rows = new Map<number, Record<string, number>>();
    data.a.readings.forEach((r) => rows.set(r.t, { t: r.t, a: r.v })); data.b.readings.forEach((r) => rows.set(r.t, { ...(rows.get(r.t) ?? { t: r.t }), b: r.v }));
    const merged = [...rows.values()].sort((x, y) => x.t - y.t);
    const both = merged.filter((r) => r.a !== undefined && r.b !== undefined);
    return { merged, corr: pearson(both.map((r) => r.a), both.map((r) => r.b)), pairs: both.length };
  }, [data]);
  const sel = (v: string, set: (s: string) => void, list: SensorInfo[]) => (<select value={v} onChange={(e) => set(e.target.value)} className={`${input} w-72`}>{list.map((s) => <option key={s.sensorId} value={s.sensorId}>{s.name} · #{s.sensorId}</option>)}</select>);
  const sa = data ? stat(data.a.readings) : null, sb = data ? stat(data.b.readings) : null;
  const row = (k: string, a: string, b: string) => (<tr className="border-t border-[#3a2c1e]/60"><td className="py-1 text-slate-400">{k}</td><td className="font-mono">{a}</td><td className="font-mono">{b}</td></tr>);
  return (
    <Panel title="Compare locations · last 30 days, two sensors side by side">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-400">A<br />{sel(aId, setAId, sensors)}</label>
        <label className="text-xs text-slate-400">B<br />{sel(bId, setBId, bList)}</label>
        <button className={btn} onClick={run} disabled={busy || !aId || !bId}>{busy ? "Comparing…" : "Compare"}</button>
        <form onSubmit={searchB} className="flex items-end gap-2"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Set B to another city…" className={input} /><button className={btn}>Find</button></form>
      </div>
      {err && <div className="mt-2 text-sm text-red-300">{err}</div>}
      {data && sa && sb && view && (<>
        <div className="mt-3 h-72"><ResponsiveContainer><LineChart data={view.merged}><CartesianGrid stroke="#3a2c1e" /><XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(t) => new Date(t).toISOString().slice(5, 10)} stroke="#8b98a5" fontSize={11} /><YAxis stroke="#8b98a5" fontSize={11} width={36} /><Tooltip labelFormatter={(t) => fmtT(t as number)} contentStyle={{ background: "#1e1812", border: "1px solid #3a2c1e" }} /><Legend />
          <Line dataKey="a" name={`A · ${data.an.slice(0, 24)}`} stroke="#f59e0b" dot={false} strokeWidth={1.6} isAnimationActive={false} /><Line dataKey="b" name={`B · ${data.bn.slice(0, 24)}`} stroke="#60a5fa" dot={false} strokeWidth={1.6} isAnimationActive={false} /></LineChart></ResponsiveContainer></div>
        <table className="mt-2 w-full text-xs"><thead className="text-left text-amber-300/70"><tr><th></th><th>A</th><th>B</th></tr></thead><tbody>
          {row("Mean PM2.5 (µg/m³)", sa.mean.toFixed(1), sb.mean.toFixed(1))}{row("Median", sa.median.toFixed(1), sb.median.toFixed(1))}{row("95th percentile", sa.p95.toFixed(1), sb.p95.toFixed(1))}{row("Max", sa.max.toFixed(1), sb.max.toFixed(1))}
          {row("Hourly readings", String(data.a.readings.length), String(data.b.readings.length))}{row("Completeness", data.a.reliability.completeness + "%", data.b.reliability.completeness + "%")}
          {row("Anomalies detected", String(data.a.anomalies.length), String(data.b.anomalies.length))}{row("Data Reliability Index", String(data.a.reliability.index), String(data.b.reliability.index))}</tbody></table>
        <p className="mt-2 text-xs text-slate-300">Correlation between A and B over {view.pairs} shared hours: <b className="font-mono">{Number.isFinite(view.corr) ? round(view.corr).toFixed(2) : "n/a"}</b>. <span className="text-slate-400">Far-apart sensors are not expected to move together.</span></p>
      </>)}
    </Panel>
  );
}

/* ================= 4. ASK THE INVESTIGATION ================= */
const SUGGEST = ["Why did this sensor spike?", "Which neighbouring sensor gave the strongest supporting evidence?", "Was this sensor reporting consistently?", "What does the skeptic worry about?", "What should be checked next?"];
export function AskPanel({ inv }: { inv: Investigation }) {
  const [q, setQ] = useState(""); const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ q: string; a?: string; cites?: { key: string; verified: boolean }[]; err?: string }[]>([]);
  const context = useMemo(() => ({
    sensor: inv.sensor.name, range: { from: new Date(inv.range.from).toISOString(), to: new Date(inv.range.to).toISOString() },
    metrics: inv.metrics, strength: inv.strength, checks: inv.checks, verdict: inv.adjudication?.data,
    neighbor: inv.reports.neighbor?.data, historical: inv.reports.historical?.data, investigator: inv.reports.investigator?.data, skeptic: inv.reports.skeptic?.data,
    reliability: inv.reliability, anomalies: inv.anomalies.slice(0, 20).map((a) => ({ type: a.type, start: new Date(a.start).toISOString(), hours: a.hours, stats: a.stats })),
    neighbours: inv.series.neighbors.map((n, i) => ({ id: `neighbor.${i}`, name: n.name, distanceKm: n.distanceKm })),
  }), [inv]);
  async function ask(text: string) {
    if (!text.trim() || busy) return; setBusy(true); setQ("");
    const r = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: text, context }) }).then((x) => x.json()).catch(() => ({ error: "network error" }));
    setLog((l) => [{ q: text, a: r.answer, cites: r.cites, err: r.error }, ...l]); setBusy(false);
  }
  return (
    <Panel title="Ask the investigation · answers grounded only in this investigation's data">
      <div className="mb-2 flex flex-wrap gap-1.5">{SUGGEST.map((s) => <button key={s} onClick={() => ask(s)} disabled={busy} className="rounded-full border border-[#5a4026] px-2.5 py-1 text-[11px] text-amber-100 hover:bg-[#2a2018] disabled:opacity-40">{s}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex gap-2"><input value={q} onChange={(e) => setQ(e.target.value)} maxLength={400} placeholder="Ask about this sensor, its neighbours, the evidence…" className={`${input} flex-1`} /><button className={btn} disabled={busy}>{busy ? "Thinking…" : "Ask"}</button></form>
      <div className="mt-3 space-y-2">{log.map((m, i) => (
        <div key={i} className="rounded-md border border-[#3a2c1e] bg-black/20 p-2 text-sm"><div className="text-xs text-amber-300">Q: {m.q}</div>
          {m.err ? <div className="text-red-300">{m.err}</div> : <><div className="mt-1 text-slate-100">{m.a}</div><div className="mt-1 flex flex-wrap gap-1">{m.cites?.map((c) => <span key={c.key} className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${c.verified ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`} title={c.verified ? "found in this investigation's data" : "not found in the provided data"}>{c.key}</span>)}</div></>}</div>))}</div>
      <p className="mt-2 text-[11px] text-slate-400">One LLM call per question, with only this investigation as context. Cited keys are checked against the provided metrics; unmatched ones are flagged amber.</p>
    </Panel>
  );
}

/* ================= 5. CROSS-POLLUTANT ================= */
interface CrossRow { parameter: string; units: string; readingsInWindow: number; baselineMedian: number; windowMean: number; windowZ: number; correlationOutsideWindow: number; pairedObs: number; movedWithPm25: boolean | null }
export function CrossPanel({ inv, sensor }: { inv: Investigation; sensor: SensorInfo | undefined }) {
  const [d, setD] = useState<{ available: string[]; rows: CrossRow[] } | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const p = inv.primary;
  async function run() {
    if (!p || !sensor) return; setBusy(true); setErr("");
    const r = await fetch(`/api/crosspollutant?locationId=${sensor.locationId}&sensorId=${sensor.sensorId}&start=${p.start}&end=${p.end}`).then((x) => x.json()).catch(() => ({ error: "network error" }));
    setBusy(false); if (r.error) setErr(r.error); else setD(r);
  }
  return (
    <Panel title="Cross-pollutant check · did other gases/particles at this station move too?" right={<button className={btn + " py-1 text-xs"} onClick={run} disabled={busy || !p || !sensor}>{busy ? "Checking…" : d ? "Re-run" : "Run check"}</button>}>
      {err && <div className="text-sm text-red-300">{err}</div>}
      {!d && !err && <p className="text-xs text-slate-400">Pulls the other pollutants measured at the same station (PM10, PM1, NO₂, O₃, CO, SO₂) and compares the anomaly window with each one's prior 48 h. Deterministic statistics, no LLM.</p>}
      {d && (d.rows.length ? (<>
        <table className="w-full text-xs"><thead className="text-left text-amber-300/70"><tr><th>Pollutant</th><th>Baseline median</th><th>Window mean</th><th>z</th><th>Moved?</th><th>r with PM2.5 (baseline)</th></tr></thead><tbody className="font-mono">
          {d.rows.map((r) => (<tr key={r.parameter} className="border-t border-[#3a2c1e]/60"><td className="font-sans uppercase">{r.parameter} <span className="text-slate-400 normal-case">{r.units}</span></td><td>{Number.isFinite(r.baselineMedian) ? r.baselineMedian : "–"}</td><td>{Number.isFinite(r.windowMean) ? r.windowMean : "no data"}</td><td>{Number.isFinite(r.windowZ) ? r.windowZ : "–"}</td>
            <td className={r.movedWithPm25 ? "text-red-300" : r.movedWithPm25 === false ? "text-slate-400" : "text-slate-400"}>{r.movedWithPm25 === null ? "n/a" : r.movedWithPm25 ? "yes" : "no"}</td><td>{Number.isFinite(r.correlationOutsideWindow) ? r.correlationOutsideWindow : "–"}</td></tr>))}</tbody></table>
        <p className="mt-2 text-[11px] text-slate-400">z = how far the window mean sits from the prior-48 h median, in MAD units (|z| ≥ 3.5 = "moved"). Several pollutants rising together is consistent with a combustion or traffic-type event, and PM2.5 moving alone is consistent with other causes, but neither identifies a source.</p></>)
        : <p className="text-sm text-slate-300">This station reports only: <b>{d.available.join(", ") || "PM2.5"}</b>. No other pollutant to compare. Try a regulatory-monitor station (e.g. via the Global radar).</p>)}
    </Panel>
  );
}

/* ================= HISTORY ================= */
import { clearHistory, loadHistory, removeHistory, type HistoryItem } from "@/lib/history";
export function HistoryView({ onRerun }: { onRerun: (h: HistoryItem) => void }) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  useEffect(() => setItems(loadHistory()), []);
  const V: Record<string, string> = { real_event: "text-red-300", sensor_fault: "text-amber-300", data_gap: "text-slate-300", inconclusive: "text-blue-300" };
  return (
    <Panel title="Investigation history · stored only in this browser" right={items.length ? <button className="text-xs text-amber-300 underline" onClick={() => { clearHistory(); setItems([]); }}>clear all</button> : undefined}>
      {items.length === 0 ? <p className="text-sm text-slate-400">No investigations yet. Finished investigations are remembered here and used to find similar incidents later.</p> : (
        <div className="space-y-1.5">{items.map((h) => (
          <div key={h.id} className="flex flex-wrap items-center gap-2 rounded-md border border-[#3a2c1e] bg-black/20 px-2 py-1.5 text-xs">
            <b className={`w-28 capitalize ${V[h.verdict ?? ""] ?? ""}`}>{h.verdict?.replace("_", " ") ?? "no verdict"}</b>
            <span className="min-w-[160px] flex-1 truncate">{h.name}</span>
            <span className="text-slate-400">{h.type} · {h.start ? fmtT(h.start).slice(0, 16) : ""} · {h.hours} h</span>
            <span className="text-slate-400">strength {h.band ?? "–"}</span>
            <span className="text-slate-500">saved {new Date(h.savedAt).toISOString().slice(0, 16).replace("T", " ")}</span>
            <button className={btn + " py-1 text-[11px]"} onClick={() => onRerun(h)}>Re-investigate</button>
            <button aria-label="Delete this entry" className="text-slate-400 hover:text-red-300" onClick={() => { removeHistory(h.id); setItems(loadHistory()); }}>✕</button>
          </div>))}</div>)}
    </Panel>
  );
}
