"use client";
import { useState } from "react";
import type { Investigation } from "@/lib/pipeline";
import { explain } from "@/lib/explain";

const VERDICT: Record<string, { label: string; cls: string }> = {
  real_event: { label: "Real pollution event", cls: "bg-red-500/15 text-red-300 border-red-500/40" },
  sensor_fault: { label: "Sensor fault", cls: "bg-amber-500/15 text-amber-300 border-amber-500/40" },
  data_gap: { label: "Data gap", cls: "bg-slate-500/20 text-slate-300 border-slate-500/40" },
  inconclusive: { label: "Inconclusive", cls: "bg-blue-500/15 text-blue-300 border-blue-500/40" },
};
const ALT_CLS = { favored: "bg-emerald-500/20 text-emerald-300", plausible: "bg-amber-500/20 text-amber-300", unlikely: "bg-slate-500/20 text-slate-400" } as const;
const BAND_CLS = { Strong: "text-emerald-300", Moderate: "text-amber-300", Limited: "text-red-300" } as const;
const SEV = { low: "text-slate-300", medium: "text-amber-300", high: "text-red-300" } as const;

function Evidence({ inv, claim, metric, verified }: { inv: Investigation; claim: string; metric: string; verified: boolean }) {
  const [open, setOpen] = useState(false);
  const ex = open ? explain(metric, inv) : null;
  return (
    <li className="rounded-md border border-[#3a2c1e]/70 bg-[#14100c]/50 p-2 text-sm">
      <button className="w-full text-left" onClick={() => setOpen(!open)}>
        <span className="mr-1 text-amber-400">{open ? "▾" : "▸"}</span>{claim}
        <div className="font-mono text-xs text-slate-400">{metric} = {String(inv.metrics?.[metric] ?? "—")} {verified ? "" : "⚠ metric not found in provided data"}</div>
      </button>
      {ex && (
        <div className="mt-2 space-y-1 border-t border-[#3a2c1e] pt-2 text-xs text-amber-100/90">
          <div className="font-semibold text-amber-200">{ex.title}</div>
          <div className="text-slate-300">{ex.how}</div>
          {ex.details.map((d, i) => <div key={i} className="font-mono text-slate-400">{d}</div>)}
          {ex.table && (
            <div className="max-h-52 overflow-auto rounded border border-[#3a2c1e]">
              <table className="w-full font-mono text-[11px]"><thead className="sticky top-0 bg-[#1e1812] text-amber-300"><tr>{ex.table.head.map((h, i) => <th key={i} className="px-2 py-1 text-left">{h}</th>)}</tr></thead>
                <tbody>{ex.table.rows.map((r, i) => <tr key={i} className={String(r[r.length - 1]).includes("anomaly") ? "bg-red-500/10" : ""}>{r.map((c, j) => <td key={j} className="px-2 py-0.5">{c}</td>)}</tr>)}</tbody></table>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export default function Report({ inv }: { inv: Investigation }) {
  const adj = inv.adjudication;
  if (inv.note) return <div className="rounded-xl border border-slate-700 p-4 text-slate-300">{inv.note}</div>;
  if (!adj?.ok || !adj.data) return <div className="rounded-xl border border-red-500/40 p-4 text-red-300">Adjudicator unavailable: {adj?.error}. Raw agent reports are in the activity panel.</div>;
  const d = adj.data;
  const v = VERDICT[d.verdict];
  const p = inv.primary!;
  const sk = inv.reports.skeptic?.data as { verdict_robustness: string; concerns: { concern: string; severity: "low" | "medium" | "high"; source_metric: string }[] } | undefined;
  return (
    <div className="rounded-xl border border-[#3a2c1e] bg-[#1e1812] p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${v.cls}`}>{v.label}</span>
        {inv.strength && <span className="text-sm">Evidence strength: <b className={BAND_CLS[inv.strength.band]}>{inv.strength.band}</b> <span className="text-slate-400">({inv.strength.overall.toFixed(2)})</span></span>}
        <span className="text-xs text-slate-400" title="The Adjudicator's own qualitative judgement. It is NOT a calibrated probability.">model-stated confidence {(d.confidence * 100).toFixed(0)}% (uncalibrated)</span>
        <span className="text-xs text-slate-400">· {p.type.replace("_", " ")} · {new Date(p.start).toISOString().slice(0, 16).replace("T", " ")} UTC · {p.hours} h</span>
      </div>
      <p className="mt-3 text-slate-100">{d.summary}</p>
      {inv.reproducibility && (() => { const r = inv.reproducibility; const agree = r.reference.verdict === d.verdict; return (
        <div className="mt-3 rounded-md border border-[#3a2c1e] bg-black/20 p-2 text-xs">
          <b className={agree ? "text-emerald-300" : "text-amber-300"}>{agree ? "✓ Rule-based cross-check agrees" : "⚠ Rule-based cross-check differs"}</b>: the deterministic rule gives <b className="capitalize">{r.reference.verdict.replace("_", " ")}</b> — {r.reference.rule}
          <div className="mt-1 font-mono text-[10px] text-slate-400">reproducibility · input hash {r.inputHash} · {r.models.adjudicator} · temperature {r.temperature} · same inputs always yield the same statistics and cross-check; LLM wording can still vary</div>
        </div>); })()}

      {inv.strength && (
        <div className="mt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300/70">Evidence strength breakdown <span className="normal-case text-slate-400">· deterministic, not a probability</span></h3>
          <div className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {inv.strength.components.map((c) => (
              <div key={c.key} title={c.note} className="text-xs">
                <div className="flex justify-between text-slate-300"><span>{c.label}</span><span className="font-mono">{c.value === null ? "n/a" : c.value.toFixed(2)}</span></div>
                <div className="h-1.5 rounded bg-[#14100c]"><div className="h-1.5 rounded bg-amber-400" style={{ width: `${(c.value ?? 0) * 100}%`, opacity: c.value === null ? 0.2 : 1 }} /></div>
                <div className="truncate text-[10px] text-slate-400">{c.note}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {d.alternatives.length > 0 && (
        <div className="mt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300/70">Competing hypotheses</h3>
          <ul className="mt-2 space-y-1.5">
            {d.alternatives.map((a) => (
              <li key={a.name} className="flex gap-2 text-sm"><span className={`h-fit shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${ALT_CLS[a.status]}`}>{a.status}</span><span><b className="capitalize">{a.name.replace("_", " ")}</b> — <span className="text-slate-300">{a.reason}</span></span></li>
            ))}
          </ul>
        </div>
      )}

      {sk && (
        <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">Skeptic review · verdict looks <b>{sk.verdict_robustness}</b></h3>
          <ul className="mt-1.5 space-y-1 text-sm">{sk.concerns.map((c, i) => <li key={i}><span className={`mr-1 text-[11px] font-semibold uppercase ${SEV[c.severity]}`}>{c.severity}</span>{c.concern} <span className="font-mono text-[11px] text-slate-400">[{c.source_metric}]</span></li>)}</ul>
        </div>
      )}
      {d.caveats.length > 0 && <ul className="mt-3 list-inside list-disc text-xs text-slate-400">{d.caveats.map((c, i) => <li key={i}>{c}</li>)}</ul>}

      <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-amber-300/70">Evidence <span className="normal-case text-slate-400">· click any item to trace it to the underlying data</span></h3>
      <ul className="mt-2 space-y-1.5">{adj.evidence!.map((e, i) => <Evidence key={i} inv={inv} claim={e.claim} metric={e.source_metric} verified={e.verified} />)}</ul>
    </div>
  );
}
