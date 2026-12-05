"use client";
import type { Investigation } from "@/lib/pipeline";
import { Panel, fmtT } from "./Dashboard";

type AnyRes = { ok: boolean; data?: Record<string, unknown>; error?: string; repaired?: boolean; skipped?: string } | undefined;

function line(key: string, r: AnyRes, inv: Investigation): string {
  if (!r) return "not run";
  if (r.skipped) return `Skipped by the orchestrator: ${r.skipped}.`;
  if (!r.ok) return `failed: ${r.error}`;
  const d = r.data ?? {};
  if (key === "neighbor") return `Assessment: ${d.assessment}. ${d.reasoning}`;
  if (key === "historical") return `Assessment: ${d.assessment}. ${d.reasoning}`;
  if (key === "investigator") {
    const h = (d.hypotheses as { name: string; likelihood: string }[]) ?? [];
    return "Hypotheses: " + h.map((x) => `${x.name.replace("_", " ")} (${x.likelihood})`).join(", ");
  }
  if (key === "skeptic") return `Verdict looks ${d.verdict_robustness}. ${(d.concerns as unknown[]).length} concern(s) raised against: "${d.leading_claim}"`;
  return `Verdict: ${inv.adjudication?.data?.verdict}`;
}

export function ActivityPanel({ inv }: { inv: Investigation }) {
  const items: { key: string; label: string; r: AnyRes }[] = [
    { key: "neighbor", label: "Neighbor Agent", r: inv.reports.neighbor as AnyRes },
    { key: "historical", label: "Historical Agent", r: inv.reports.historical as AnyRes },
    { key: "investigator", label: "Investigator Agent", r: inv.reports.investigator as AnyRes },
    { key: "skeptic", label: "Skeptic Agent — challenges the others", r: inv.reports.skeptic as AnyRes },
    { key: "adjudicator", label: "Adjudicator — weighs everything, incl. the skeptic", r: inv.adjudication as AnyRes },
  ];
  return (
    <Panel title="Investigation activity · how the agents reasoned">
      <ol className="space-y-2">
        {items.map((it, i) => (
          <li key={it.key} className="rounded-md border border-[#3a2c1e] bg-[#14100c]/50 p-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#3a2c1e] text-[11px]">{i + 1}</span>
              <b>{it.label}</b>
              <span className={`text-[11px] ${it.r?.ok ? "text-emerald-300" : it.r?.skipped ? "text-slate-400" : "text-red-300"}`}>{it.r?.ok ? (it.r.repaired ? "completed (JSON repaired)" : "completed") : it.r?.skipped ? "skipped" : "failed"}</span>
            </div>
            <p className="mt-1 text-xs text-slate-300">{line(it.key, it.r, inv)}</p>
            <details className="mt-1 text-xs text-slate-400"><summary className="cursor-pointer">input sent to this agent</summary><pre className="mt-1 max-h-48 overflow-auto rounded bg-black/40 p-2">{JSON.stringify((inv.inputs ?? {})[it.key], null, 2)}</pre></details>
            <details className="mt-1 text-xs text-slate-400"><summary className="cursor-pointer">raw validated output</summary><pre className="mt-1 max-h-48 overflow-auto rounded bg-black/40 p-2">{JSON.stringify(it.r?.data ?? it.r?.error, null, 2)}</pre></details>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] text-slate-400">Neighbor, Historical and Investigator run in parallel (times shown above are each agent's own duration); the Skeptic and Adjudicator run after them. Total wall time {(inv.timing.totalMs / 1000).toFixed(1)} s.</p>
    </Panel>
  );
}

export function ChecksPanel({ inv }: { inv: Investigation }) {
  return (
    <Panel title="Scientific validity checks">
      <ul className="space-y-1.5 text-xs">
        {inv.checks.map((c, i) => (
          <li key={i} className="flex gap-2"><span className={`w-14 shrink-0 font-semibold ${c.ok === true ? "text-emerald-300" : c.ok === false ? "text-red-300" : "text-amber-300"}`}>{c.ok === true ? "✓ pass" : c.ok === false ? "✕ fail" : "? unverified"}</span><span><b>{c.label}.</b> <span className="text-slate-400">{c.detail}</span></span></li>
        ))}
      </ul>
    </Panel>
  );
}

export function OnsetPanel({ inv }: { inv: Investigation }) {
  const m = inv.metrics ?? {};
  const rows = inv.series.neighbors.map((n, i) => ({ n, lag: m[`neighbor.${i}.onset_lag_h`], ext: m[`neighbor.${i}.window_extreme`], corr: m[`neighbor.${i}.corr_outside_window`], ov: m[`neighbor.${i}.overlapping_anomalies`] }));
  return (
    <Panel title="Propagation · who saw it, and when" right={<span className="text-[10px] text-slate-400">lag vs target onset, hours</span>}>
      <table className="w-full text-xs">
        <thead className="text-left text-amber-300/70"><tr><th>Station</th><th>km</th><th>Onset lag</th><th>Extreme</th><th>r (baseline)</th><th>Also flagged</th></tr></thead>
        <tbody className="font-mono">
          {rows.map(({ n, lag, ext, corr, ov }, i) => (
            <tr key={i} className="border-t border-[#3a2c1e]/60"><td className="max-w-[150px] truncate font-sans">{n.name}</td><td>{n.distanceKm.toFixed(1)}</td>
              <td className={typeof lag === "number" ? (Math.abs(lag) <= 1 ? "text-emerald-300" : "text-amber-300") : "text-slate-400"}>{typeof lag === "number" ? (lag > 0 ? "+" : "") + lag : lag ?? "–"}</td>
              <td>{ext ?? "–"}</td><td>{corr ?? "–"}</td><td className="font-sans text-slate-400">{ov ?? "–"}</td></tr>
          ))}
        </tbody>
      </table>
      {inv.primary && <p className="mt-2 text-[11px] text-slate-400">Target onset window: {fmtT(inv.primary.start)}. A lag near 0 means the change appeared everywhere at once.</p>}
    </Panel>
  );
}

export function ReliabilityPanel({ inv }: { inv: Investigation }) {
  return (
    <Panel title="Data Reliability Index" right={<span className="text-[10px] text-slate-400" title="Heuristic from reporting completeness, gaps, flat-lines, zero readings and jumps. Not an instrument accuracy score.">heuristic · not accuracy</span>}>
      <table className="w-full text-xs">
        <thead className="text-left text-amber-300/70"><tr><th>Sensor</th><th>Index</th><th>Complete</th><th>Gaps</th><th>Flat</th><th>0/neg</th><th>Jumps</th><th>Last obs</th></tr></thead>
        <tbody className="font-mono">
          {inv.reliability.map((r, i) => (
            <tr key={i} className="border-t border-[#3a2c1e]/60"><td className="max-w-[140px] truncate font-sans">{r.isTarget ? "★ " : ""}{r.name}</td>
              <td><span className="rounded px-1.5 font-bold text-black" style={{ background: r.index >= 80 ? "#34d399" : r.index >= 60 ? "#fbbf24" : "#f87171" }}>{r.index}</span></td>
              <td>{r.completeness}%</td><td>{r.gaps}</td><td>{r.flatlines}</td><td>{r.zeroNeg}</td><td>{r.jumps}</td><td className="text-slate-400">{r.lastObs ? new Date(r.lastObs).toISOString().slice(5, 13).replace("T", " ") + "h" : "–"}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-slate-400">Index = 40% completeness + 20% no flat-lines + 20% few gaps + 10% no zero/negative + 10% few unexplained jumps, over the fetched window.</p>
    </Panel>
  );
}
