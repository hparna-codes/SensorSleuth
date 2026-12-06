"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Sidebar, { MobileNav } from "@/components/Sidebar";
import EvidenceGraph from "@/components/Graph";
import { saveInvestigation, type HistoryItem } from "@/lib/history";
import WhatIf from "@/components/WhatIf";
import GuideView from "@/components/Guide";
import { AskPanel, CompareView, CrossPanel, HistoryView, NetworkView, RadarView, type Station } from "@/components/Views";
import { AutopsyPanel, FingerprintPanel, WindBadge, fingerprintOf } from "@/components/Insights";
import Chart from "@/components/Chart";
import Report from "@/components/Report";
import { AnomalyCharts, AnomalyList, Kpi, Panel, SensorMap3D, TimeBar } from "@/components/Dashboard";
import { ActivityPanel, ChecksPanel, OnsetPanel, ReliabilityPanel } from "@/components/Activity";
import type { Investigation, ProgressEvent, StepId } from "@/lib/pipeline";
import type { Anomaly, SensorInfo } from "@/lib/types";

const STEPS: { id: StepId; label: string; sub: string }[] = [
  { id: "fetch", label: "Fetch", sub: "OpenAQ v3" },
  { id: "detect", label: "Detect", sub: "median/MAD · no LLM" },
  { id: "neighbor", label: "Neighbor", sub: "agent" },
  { id: "historical", label: "Historical", sub: "agent" },
  { id: "investigator", label: "Investigator", sub: "agent" },
  { id: "skeptic", label: "Skeptic", sub: "challenges the others" },
  { id: "adjudicator", label: "Adjudicator", sub: "final verdict" },
];
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const HOUR = 3600_000;

interface Step extends ProgressEvent { at: number; took?: number }

export default function Home() {
  const [city, setCity] = useState("");
  const [sensors, setSensors] = useState<SensorInfo[]>([]);
  const [sel, setSel] = useState("");
  const [from, setFrom] = useState(day(Date.now() - 7 * 864e5));
  const [to, setTo] = useState(day(Date.now()));
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState("");
  const [steps, setSteps] = useState<Record<string, Step>>({});
  const [busy, setBusy] = useState(false);
  const [inv, setInv] = useState<Investigation | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [view, setView] = useState("investigate");
  const [autoRun, setAutoRun] = useState(false);
  const [center, setCenter] = useState<{ lat: number; lon: number; label: string }>({ lat: 34.0522, lon: -118.2437, label: "Los Angeles, USA" });
  const [focus, setFocus] = useState<Anomaly | null>(null);
  const [now, setNow] = useState(0);
  const t0 = useRef(0);
  const replayEnd = useRef<number | null>(null);

  useEffect(() => {
    fetch("/api/sensors").then((r) => r.json()).then((d) => {
      if (d.error) return setErr(d.error);
      setCity(d.city); setSensors(d.sensors); setSel(String(d.sensors[0]?.sensorId ?? ""));
    }).catch((e) => setErr(String(e)));
  }, []);

  const bounds = useMemo(() => {
    if (!inv) return { min: 0, max: 1 };
    const ts = inv.series.target.map((r) => r.t);
    return { min: Math.min(...ts), max: Math.max(...ts) };
  }, [inv]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setT((x) => { const step = replayEnd.current ? HOUR : 3 * HOUR; const end = replayEnd.current ?? bounds.max; if (x + step > end) { setPlaying(false); replayEnd.current = null; return Math.min(end, bounds.max); } return x + step; }), (replayEnd.current ? 330 : 110) / speed);
    return () => clearInterval(id);
  }, [playing, bounds, speed]);

  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [busy]);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setSearching(true); setErr(""); setNote("");
    try {
      const g = await fetch("/api/geocode?q=" + encodeURIComponent(q.trim())).then((r) => r.json());
      if (g.error) throw new Error(g.error);
      const p = g.places[0] as { label: string; lat: number; lon: number };
      const d = await fetch(`/api/sensors?lat=${p.lat}&lon=${p.lon}&label=${encodeURIComponent(p.label)}`).then((r) => r.json());
      if (d.error) throw new Error(d.error);
      if (!d.sensors.length) throw new Error(d.note ?? "No sensors found near " + p.label);
      setCity(p.label); setCenter({ lat: p.lat, lon: p.lon, label: p.label }); setSensors(d.sensors); setSel(String(d.sensors[0].sensorId)); setInv(null); setSteps({});
      setNote(`Nearest active sensor to ${p.label}: ${d.sensors[0].name}, ${d.sensors[0].distanceKm.toFixed(1)} km away.${d.note ? " " + d.note : ""}`);
    } catch (x) { setErr(x instanceof Error ? x.message : String(x)); }
    setSearching(false);
  }

  /** Open any station (from radar / feed): load its neighbourhood, select it, and start the investigation. */
  async function openStation(s: Station) {
    setErr(""); setView("investigate"); window.scrollTo({ top: 0 });
    const d = await fetch(`/api/sensors?lat=${s.lat}&lon=${s.lon}&label=${encodeURIComponent(s.name)}`).then((r) => r.json()).catch(() => null);
    const list: SensorInfo[] = d?.sensors ?? [];
    const here = list.find((x) => x.sensorId === s.sensorId) ?? { sensorId: s.sensorId, locationId: s.locationId, name: s.name, lat: s.lat, lon: s.lon, datetimeFirst: null, datetimeLast: null, distanceKm: 0 };
    setSensors([here, ...list.filter((x) => x.sensorId !== s.sensorId)]); setCity(s.name); setCenter({ lat: s.lat, lon: s.lon, label: s.name });
    setSel(String(s.sensorId)); setInv(null); setSteps({}); setAutoRun(true);
  }
  useEffect(() => { if (autoRun && sel && sensors.length) { setAutoRun(false); run(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [autoRun, sel, sensors]);

  function rerun(h: HistoryItem) { setFrom(day(h.from)); setTo(day(h.to)); openStation({ sensorId: h.sensorId, locationId: 0, name: h.name, lat: h.lat, lon: h.lon }); }

  function run() {
    const s = sensors.find((x) => String(x.sensorId) === sel);
    if (!s) return;
    setBusy(true); setInv(null); setSteps({}); setErr(""); setPlaying(false); t0.current = Date.now();
    const q = new URLSearchParams({ sensorId: sel, name: s.name, lat: String(s.lat), lon: String(s.lon), from: new Date(from).toISOString(), to: new Date(to + "T23:59:59Z").toISOString() });
    const e = new EventSource(`/api/investigate?${q}`);
    e.addEventListener("progress", (m) => {
      const p: ProgressEvent = JSON.parse((m as MessageEvent).data);
      setSteps((o) => ({ ...o, [p.step]: { ...p, at: Date.now(), took: p.status === "start" ? undefined : Date.now() - (o[p.step]?.at ?? Date.now()) } }));
    });
    e.addEventListener("result", (m) => {
      const r: Investigation = JSON.parse((m as MessageEvent).data);
      if (r.primary) { const f = fingerprintOf(r.series.target, r.primary, null); saveInvestigation(r, { magnitude: f.magnitude, duration: f.duration, riseRate: f.riseRate }); }
      setInv(r); setFocus(r.primary); setT(r.primary ? r.primary.start : r.range.from); setBusy(false); e.close();
    });
    e.addEventListener("fatal", (m) => { setErr(JSON.parse((m as MessageEvent).data).error); setBusy(false); e.close(); });
    e.onerror = () => { if (e.readyState === EventSource.CLOSED) return; setBusy(false); e.close(); setErr((x) => x || "Connection lost"); };
  }

  const pick = (a: Anomaly) => { setFocus(a); replayEnd.current = null; setPlaying(false); setT(a.start); };
  const replay = () => { if (!inv?.primary) return; const a = inv.primary; setFocus(a); replayEnd.current = Math.min(bounds.max, a.end + 12 * HOUR); setT(Math.max(bounds.min, a.start - 12 * HOUR)); setPlaying(true); };
  const vals = inv?.series.target.map((r) => r.v) ?? [];
  const inRange = inv ? inv.anomalies.filter((a) => a.end >= inv.range.from && a.start <= inv.range.to).length : 0;

  return (
    <div className="mx-auto flex max-w-[1850px] gap-3 p-3 text-amber-50">
    <Sidebar inv={inv} city={city} sensors={sensors.length} busy={busy} view={view} setView={setView} />
    <main id="main" className="min-w-0 flex-1 space-y-3">
      <MobileNav inv={inv} view={view} setView={setView} />
      <header className="flex items-center justify-between rounded-xl border border-[#3a2c1e] bg-[#1e1812] px-4 py-2">
        <div>
          <h1 className="text-xl font-bold tracking-wide">SENSOR<span className="text-amber-400">SLEUTH</span></h1>
          <p className="text-[11px] text-amber-300/60">Real pollution event or failing sensor? A team of AI agents investigates live OpenAQ PM2.5 data.</p>
        </div>
        <div className="text-right text-xs text-amber-300/70">{city}<br />{sensors.length} active PM2.5 sensors</div>
      </header>

      {view === "radar" && <RadarView onInvestigate={openStation} />}
      {view === "network" && <NetworkView center={center} onInvestigate={openStation} />}
      {view === "guide" && <GuideView onStart={() => { setView("investigate"); window.scrollTo({ top: 0 }); }} />}
      {view === "history" && <HistoryView onRerun={rerun} />}
      {view === "compare" && <CompareView sensors={sensors} initial={sel} />}
      <div className={view === "investigate" ? "space-y-3" : "hidden"}>
      <form onSubmit={search} className="flex flex-wrap items-center gap-2 rounded-xl border border-[#3a2c1e] bg-[#1e1812] p-3">
        <span className="text-amber-300">⌕</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a city or zip code, e.g. London, 90012, Delhi, 10001…" className="min-w-[260px] flex-1 rounded-md border border-[#3a2c1e] bg-[#14100c] p-2 text-sm text-white placeholder:text-slate-400" />
        <button disabled={searching || q.trim().length < 2} className="rounded-md border border-amber-400/60 bg-amber-400/10 px-4 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-400/20 disabled:opacity-40">{searching ? "Searching…" : "Find nearest sensor"}</button>
        {note && <div className="w-full text-xs text-emerald-300">{note}</div>}
      </form>

      <section className="flex flex-wrap items-end gap-3 rounded-xl border border-[#3a2c1e] bg-[#1e1812] p-3">
        <label className="text-xs text-amber-300/80">Sensor<br />
          <select className="mt-1 w-80 rounded-md border border-[#3a2c1e] bg-[#14100c] p-2 text-sm text-white" value={sel} onChange={(e) => setSel(e.target.value)}>
            {sensors.map((s) => <option key={s.sensorId} value={s.sensorId}>{s.name} · #{s.sensorId}{s.distanceKm !== undefined ? ` · ${s.distanceKm.toFixed(1)} km` : ""}</option>)}
          </select></label>
        <label className="text-xs text-amber-300/80">From<br /><input type="date" className="mt-1 rounded-md border border-[#3a2c1e] bg-[#14100c] p-2 text-sm text-white" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs text-amber-300/80">To<br /><input type="date" className="mt-1 rounded-md border border-[#3a2c1e] bg-[#14100c] p-2 text-sm text-white" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button onClick={run} disabled={busy || !sel} className="rounded-md bg-amber-500 px-6 py-2 font-semibold text-black shadow-[0_0_18px_#f59e0b66] disabled:opacity-40">{busy ? `Investigating… ${Math.round((now - t0.current) / 1000)}s` : "Investigate"}</button>
      </section>

      {!inv && !busy && Object.keys(steps).length === 0 && (
        <section className="rounded-xl border border-[#3a2c1e] bg-[#1e1812] p-4 text-sm text-slate-300">
          <h2 className="mb-2 text-base font-semibold text-amber-100">How an investigation works</h2>
          <ol className="grid gap-3 md:grid-cols-4">
            {[["1 · Detect", "Deterministic statistics (no AI) find spikes, drops, flat-lines and gaps in 30 days of hourly PM2.5."], ["2 · Investigate", "Neighbor, Historical and Investigator agents examine the evidence. Agents with nothing to work on are skipped."], ["3 · Challenge", "A Skeptic attacks the leading explanation before the Adjudicator rules."], ["4 · Trace", "Every claim links back to real measurements. Replay it in 3D, or change assumptions in the What-If simulator."]].map(([t, d]) => (<li key={t} className="rounded-lg border border-[#3a2c1e] bg-black/20 p-3"><div className="mb-1 font-semibold text-amber-300">{t}</div>{d}</li>))}
          </ol>
          <p className="mt-3 text-xs text-slate-400">Pick a sensor above (or search a city or zip code) and press <b>Investigate</b>. Try the <b>Global radar</b> to find stations anywhere.</p>
        </section>)}
      {err && <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{err}</div>}

      {(busy || Object.keys(steps).length > 0) && (
        <ol aria-live="polite" aria-label="Investigation progress" className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-7">
          {STEPS.map((s) => {
            const p = steps[s.id]; const st = p?.status;
            const color = st === "skip" ? "border-slate-500/40 text-slate-400" : st === "error" ? "border-red-500/50 text-red-300" : st === "done" ? "border-emerald-500/50 text-emerald-300" : st === "start" ? "border-amber-400/60 text-amber-200" : "border-[#3a2c1e] text-slate-400";
            return (
              <li key={s.id} className={`rounded-lg border bg-[#1e1812] p-2 text-xs ${color}`}>
                <div className="flex items-center justify-between font-semibold"><span>{st === "skip" ? "⤼" : st === "done" ? "✓" : st === "error" ? "✕" : st === "start" ? <span className="animate-pulse">●</span> : "○"} {s.label}</span>{p?.took !== undefined && <span className="font-mono text-[10px] opacity-70">{(p.took / 1000).toFixed(1)}s</span>}</div>
                <div className="truncate text-[10px] opacity-70">{st === "error" || st === "skip" ? (st === "skip" ? "skipped: " : "") + p.detail : p?.detail ?? s.sub}</div>
              </li>
            );
          })}
        </ol>
      )}

      {inv && (
        <>
          <div id="sec-verdict" className="grid scroll-mt-3 items-start gap-3 lg:grid-cols-[1fr_420px]">
            <Report inv={inv} />
            <div className="space-y-3 lg:sticky lg:top-3">
            <div className="grid grid-cols-3 gap-2">
              <Kpi label="Mean PM2.5" value={vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : "–"} sub="µg/m³ · window" color="#f59e0b" />
              <Kpi label="Max PM2.5" value={vals.length ? Math.max(...vals).toFixed(1) : "–"} sub="µg/m³" color="#fb7185" />
              <Kpi label="Evidence strength" value={inv.strength ? inv.strength.band : "–"} sub={`${inRange} anomalies in range`} color="#fde68a" />
              <div className="col-span-3 rounded-lg border border-[#3a2c1e] bg-[#1e1812] p-3 text-xs text-amber-200/80">
                {inv.series.neighbors.length} neighbouring sensors ≤10 km · {inv.series.target.length} hourly readings · {inv.anomalies.length} anomalies in 30 d. Press “Replay incident” under the map to watch it unfold across the network. Wall time {(inv.timing.totalMs / 1000).toFixed(1)} s (agents ran partly in parallel).
              </div>
            </div>
            <div id="sec-propagation" className="scroll-mt-3"><OnsetPanel inv={inv} /></div>
            <div id="sec-checks" className="scroll-mt-3"><ChecksPanel inv={inv} /></div>
            </div>
          </div>

          {inv.primary && <div id="sec-graph" className="scroll-mt-3"><EvidenceGraph inv={inv} /></div>}
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <div id="sec-map" className="scroll-mt-3"><Panel title="3D sensor network · scrub through time" right={<WindBadge lat={inv.sensor.lat} lon={inv.sensor.lon} t={t} onset={inv.primary ? inv.primary.start : null} />}>
              <SensorMap3D inv={inv} t={t} />
              <TimeBar min={bounds.min} max={bounds.max} t={t} setT={(x) => { replayEnd.current = null; setT(x); }} playing={playing} setPlaying={(p) => { if (p) replayEnd.current = null; setPlaying(p); }} anomalies={inv.anomalies} onReplay={inv.primary ? replay : undefined} speed={speed} setSpeed={setSpeed} />
            </Panel></div>
            <div className="space-y-3">
              <div id="sec-chart" className="scroll-mt-3"><Panel title="PM2.5 · target vs neighbours" right={focus && <button className="text-[11px] text-amber-300 underline" onClick={() => setFocus(null)}>show full range</button>}>
                <Chart inv={inv} t={t} focus={focus} onT={(x) => { setPlaying(false); setT(Math.floor(x / HOUR) * HOUR); }} />
              </Panel></div>
              <div id="sec-anomalies" className="scroll-mt-3"><Panel title={`Detected anomalies (${inv.anomalies.length}) · click to inspect`}>
                <AnomalyList inv={inv} onPick={pick} active={focus} />
              </Panel></div>
            </div>
          </div>
          {inv.primary && (
            <div className="grid gap-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
              <div className="space-y-3"><div id="sec-activity" className="scroll-mt-3"><ActivityPanel inv={inv} /></div></div>
              <div className="space-y-3"><div id="sec-reliability" className="scroll-mt-3"><ReliabilityPanel inv={inv} /></div></div>
            </div>
          )}
          <div id="sec-stats" className="scroll-mt-3"><AnomalyCharts inv={inv} /></div>
          {inv.primary && (<>
            <div id="sec-whatif" className="scroll-mt-3"><WhatIf inv={inv} /></div>
            <div className="grid gap-3 xl:grid-cols-2"><div id="sec-fingerprint" className="scroll-mt-3"><FingerprintPanel inv={inv} onPick={pick} /></div><div id="sec-autopsy" className="scroll-mt-3"><AutopsyPanel inv={inv} /></div></div>
            <div id="sec-ask" className="scroll-mt-3"><AskPanel inv={inv} /></div>
            <div id="sec-cross" className="scroll-mt-3"><CrossPanel inv={inv} sensor={sensors.find((x) => String(x.sensorId) === String(inv.sensor.sensorId))} /></div>
          </>)}
        </>
      )}
      </div>
      <footer className="pb-4 text-center text-[11px] text-slate-600">Data: OpenAQ · Weather: Open-Meteo · Map: MapLibre + OpenFreeMap (© OpenMapTiles, OpenStreetMap contributors)</footer>
    </main>
    </div>
  );
}
