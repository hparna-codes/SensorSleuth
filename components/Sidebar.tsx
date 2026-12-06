"use client";
import { useEffect, useState } from "react";
import type { Investigation } from "@/lib/pipeline";
import { download, reportMarkdown } from "@/lib/report";

const GROUPS: { title: string; items: { id: string; icon: string; label: string }[] }[] = [
  { title: "Result", items: [{ id: "sec-verdict", icon: "◈", label: "Verdict & evidence" }, { id: "sec-graph", icon: "⌥", label: "Evidence graph" }, { id: "sec-map", icon: "◎", label: "3D map & replay" }, { id: "sec-chart", icon: "∿", label: "PM2.5 chart" }, { id: "sec-anomalies", icon: "⚠", label: "Detected anomalies" }] },
  { title: "How we know", items: [{ id: "sec-activity", icon: "⇄", label: "Agent activity" }, { id: "sec-checks", icon: "✓", label: "Validity checks" }, { id: "sec-propagation", icon: "↯", label: "Propagation" }, { id: "sec-reliability", icon: "▤", label: "Sensor reliability" }, { id: "sec-stats", icon: "◔", label: "Anomaly statistics" }] },
  { title: "Explore", items: [{ id: "sec-whatif", icon: "⚗", label: "What-if simulator" }, { id: "sec-fingerprint", icon: "✦", label: "Fingerprint & leaderboard" }, { id: "sec-autopsy", icon: "✚", label: "Sensor autopsy" }, { id: "sec-ask", icon: "?", label: "Ask the investigation" }, { id: "sec-cross", icon: "⚛", label: "Cross-pollutant" }] },
];

const VIEWS = [{ id: "investigate", icon: "⌕", label: "Investigate" }, { id: "radar", icon: "◍", label: "Global radar" }, { id: "network", icon: "≋", label: "Live feed & hotspots" }, { id: "compare", icon: "⇋", label: "Compare locations" }, { id: "history", icon: "⟲", label: "History" }, { id: "guide", icon: "?", label: "User guide" }];

export default function Sidebar({ inv, city, sensors, busy, view, setView }: { inv: Investigation | null; city: string; sensors: number; busy: boolean; view: string; setView: (v: string) => void }) {
  const [active, setActive] = useState("");
  useEffect(() => {
    if (!inv) return;
    const ids = GROUPS.flatMap((g) => g.items.map((i) => i.id));
    const obs = new IntersectionObserver((es) => { const v = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]; if (v) setActive(v.target.id); }, { rootMargin: "-10% 0px -70% 0px" });
    ids.forEach((id) => { const el = document.getElementById(id); if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, [inv]);

  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const adj = inv?.adjudication?.data;
  const rows: [string, string][] = inv ? [
    ["Sensor", inv.sensor.name.slice(0, 22)],
    ["Window", `${new Date(inv.range.from).toISOString().slice(5, 10)} → ${new Date(inv.range.to).toISOString().slice(5, 10)}`],
    ["Readings", String(inv.series.target.length)],
    ["Neighbours", String(inv.series.neighbors.length)],
    ["Anomalies", String(inv.anomalies.length)],
    ["Verdict", adj ? adj.verdict.replace("_", " ") : "–"],
    ["Strength", inv.strength ? `${inv.strength.band} (${inv.strength.overall.toFixed(2)})` : "–"],
    ["Wall time", `${(inv.timing.totalMs / 1000).toFixed(1)} s`],
  ] : [];

  return (
    <aside aria-label="Sections" className="sticky top-3 hidden h-[calc(100vh-1.5rem)] w-56 shrink-0 flex-col overflow-y-auto rounded-xl border border-[#3a2c1e] bg-[#1e1812] p-3 lg:flex">
      <div className="mb-4 text-lg font-bold tracking-wide">SENSOR<span className="text-amber-400">SLEUTH</span></div>
      <div className="mb-3"><div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-amber-300/50">Views</div>{VIEWS.map((v) => (<button key={v.id} onClick={() => { setView(v.id); window.scrollTo({ top: 0, behavior: "smooth" }); }} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${view === v.id ? "bg-amber-500/15 text-amber-300" : "text-amber-100 hover:bg-[#2a2018]"}`}><span className="w-4 text-center text-amber-300">{v.icon}</span>{v.label}</button>))}</div>
      {GROUPS.map((g) => (
        <div key={g.title} className="mb-3">
          <div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-amber-300/50">{g.title}</div>
          {g.items.map((it) => (
            <button key={it.id} disabled={!inv || view !== "investigate"} onClick={() => go(it.id)} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition ${active === it.id ? "bg-amber-500/15 text-emerald-300" : "text-amber-100 hover:bg-[#2a2018]"} disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent`}>
              <span className="w-4 text-center text-amber-300">{it.icon}</span>{it.label}
            </button>
          ))}
        </div>
      ))}
      {inv && (<div className="mb-3"><div className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-amber-300/50">Export</div>
        <button onClick={() => download(`sensorsleuth-${inv.sensor.sensorId}.md`, reportMarkdown(inv), "text/markdown")} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[#2a2018]"><span className="w-4 text-center text-amber-300">⇩</span>Report (.md)</button>
        <button onClick={() => download(`sensorsleuth-${inv.sensor.sensorId}.json`, JSON.stringify(inv, null, 2), "application/json")} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-[#2a2018]"><span className="w-4 text-center text-amber-300">⇩</span>Raw data (.json)</button></div>)}
      <div className="mt-auto border-t border-[#3a2c1e] pt-3 text-xs">
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300/50">{inv ? "Investigation snapshot" : "Network"}</div>
        {inv ? rows.map(([k, v]) => (<div key={k} className="flex justify-between gap-2 py-0.5"><span className="text-slate-400">{k}</span><span className="truncate text-right font-mono text-amber-100">{v}</span></div>))
          : (<><div className="flex justify-between py-0.5"><span className="text-slate-400">City</span><span className="text-right text-amber-100">{city || "…"}</span></div><div className="flex justify-between py-0.5"><span className="text-slate-400">Sensors</span><span className="font-mono text-amber-100">{sensors}</span></div><div className="mt-2 text-[11px] text-slate-400">{busy ? "Investigating…" : "Pick a sensor and press Investigate."}</div></>)}
      </div>
    </aside>
  );
}

/** Small-screen navigation (the sidebar is hidden below the lg breakpoint). */
export function MobileNav({ inv, view, setView }: { inv: Investigation | null; view: string; setView: (v: string) => void }) {
  const chip = "shrink-0 rounded-full border px-3 py-1 text-xs";
  return (
    <nav aria-label="Sections" className="sticky top-0 z-20 -mx-3 flex gap-1.5 overflow-x-auto border-b border-[#3a2c1e] bg-[#14100c]/95 px-3 py-2 backdrop-blur lg:hidden">
      {VIEWS.map((v) => <button key={v.id} onClick={() => setView(v.id)} className={`${chip} ${view === v.id ? "border-amber-400 bg-amber-500/20 text-amber-200" : "border-[#5a4026] text-slate-300"}`}>{v.icon} {v.label}</button>)}
      {inv && view === "investigate" && GROUPS.flatMap((g) => g.items).map((it) => <button key={it.id} onClick={() => document.getElementById(it.id)?.scrollIntoView({ behavior: "smooth" })} className={`${chip} border-transparent bg-[#2a2018] text-amber-100`}>{it.label}</button>)}
    </nav>
  );
}
