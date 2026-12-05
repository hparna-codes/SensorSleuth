"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Investigation } from "@/lib/pipeline";
import { explain } from "@/lib/explain";
import { Panel } from "./Dashboard";

interface Edge { from: string; to: string; kind: "support" | "challenge" | "decide" }
const STATUS_CLS = { favored: "border-emerald-400 bg-emerald-500/10", plausible: "border-amber-400/70 bg-amber-500/10", unlikely: "border-slate-600 bg-black/20 opacity-70" } as const;

/** How the Adjudicator's evidence and the Skeptic's concerns connect to the favoured hypothesis and the verdict. Edges are inferred from the Adjudicator's own output. */
export default function EvidenceGraph({ inv }: { inv: Investigation }) {
  const d = inv.adjudication?.data;
  const sk = inv.reports.skeptic?.data as { concerns: { concern: string; severity: string; source_metric: string }[] } | undefined;
  const box = useRef<HTMLDivElement>(null);
  const refs = useRef<Record<string, HTMLElement | null>>({});
  const [paths, setPaths] = useState<{ d: string; kind: Edge["kind"] }[]>([]);
  const [sel, setSel] = useState<string | null>(null);

  const evidence = (inv.adjudication?.evidence ?? []).slice(0, 8);
  const concerns = (sk?.concerns ?? []).slice(0, 4);
  const alts = d?.alternatives ?? [];
  const favored = alts.find((a) => a.status === "favored")?.name;
  const edges: Edge[] = d ? [
    ...evidence.map((_, i): Edge => ({ from: `e${i}`, to: favored ? `h:${favored}` : "verdict", kind: "support" })),
    ...concerns.map((_, i): Edge => ({ from: `c${i}`, to: favored ? `h:${favored}` : "verdict", kind: "challenge" })),
    ...(favored ? [{ from: `h:${favored}`, to: "verdict", kind: "decide" as const }] : []),
  ] : [];

  const measure = () => {
    const b = box.current?.getBoundingClientRect(); if (!b) return;
    setPaths(edges.flatMap((e) => {
      const a = refs.current[e.from]?.getBoundingClientRect(), t = refs.current[e.to]?.getBoundingClientRect(); if (!a || !t) return [];
      const x1 = a.right - b.left, y1 = a.top + a.height / 2 - b.top, x2 = t.left - b.left, y2 = t.top + t.height / 2 - b.top, mx = (x1 + x2) / 2;
      return [{ d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, kind: e.kind }];
    }));
  };
  useLayoutEffect(() => { measure(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inv, sel]);
  useEffect(() => { const ro = new ResizeObserver(measure); if (box.current) ro.observe(box.current); return () => ro.disconnect(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inv]);

  if (!d) return null;
  const reg = (k: string) => (el: HTMLElement | null) => { refs.current[k] = el; };
  const metricOf = (k: string) => (k.startsWith("e") ? evidence[Number(k.slice(1))]?.source_metric : concerns[Number(k.slice(1))]?.source_metric);
  const ex = sel && metricOf(sel) ? explain(metricOf(sel)!, inv) : null;
  const stroke = { support: "#34d399", challenge: "#f59e0b", decide: "#fde68a" } as const;

  return (
    <Panel title="Evidence dependency graph · what supports and what challenges the verdict" right={<span className="text-[10px] text-slate-400">click an evidence or concern node to trace it</span>}>
      <div ref={box} className="relative grid grid-cols-1 gap-y-4 lg:grid-cols-[1.4fr_1fr_0.7fr] lg:gap-x-10">
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 hidden h-full w-full overflow-visible lg:block">
          {paths.map((p, i) => <path key={i} d={p.d} fill="none" stroke={stroke[p.kind]} strokeWidth={p.kind === "decide" ? 3 : 1.6} strokeDasharray={p.kind === "challenge" ? "5 4" : undefined} opacity={0.85} />)}
        </svg>
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/80">Supporting evidence</div>
          {evidence.map((e, i) => (
            <button key={i} ref={reg(`e${i}`)} onClick={() => setSel(sel === `e${i}` ? null : `e${i}`)} className={`block w-full rounded-md border px-2 py-1.5 text-left text-[11px] ${sel === `e${i}` ? "border-emerald-300 bg-emerald-500/20" : "border-emerald-500/40 bg-emerald-500/5 hover:bg-emerald-500/10"}`}>
              {e.claim}<div className="font-mono text-[10px] text-slate-400">{e.source_metric} = {String(inv.metrics?.[e.source_metric] ?? "—")}</div></button>))}
          {concerns.length > 0 && <div className="pt-1 text-[10px] font-semibold uppercase tracking-wider text-amber-300/80">Skeptic concerns</div>}
          {concerns.map((c, i) => (
            <button key={i} ref={reg(`c${i}`)} onClick={() => setSel(sel === `c${i}` ? null : `c${i}`)} className={`block w-full rounded-md border border-dashed px-2 py-1.5 text-left text-[11px] ${sel === `c${i}` ? "border-amber-300 bg-amber-500/20" : "border-amber-500/50 bg-amber-500/5 hover:bg-amber-500/10"}`}>
              <b className="uppercase">{c.severity}</b> · {c.concern}<div className="font-mono text-[10px] text-slate-400">{c.source_metric}</div></button>))}
        </div>
        <div className="space-y-1.5 self-center">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-200/70">Hypotheses</div>
          {alts.map((a) => (
            <div key={a.name} ref={reg(`h:${a.name}`)} className={`rounded-md border px-2 py-1.5 text-[11px] ${STATUS_CLS[a.status]}`}><b className="capitalize">{a.name.replace("_", " ")}</b> <span className="text-slate-400">· {a.status}</span><div className="text-slate-300">{a.reason.slice(0, 90)}{a.reason.length > 90 ? "…" : ""}</div></div>))}
        </div>
        <div className="self-center">
          <div ref={reg("verdict")} className="rounded-lg border-2 border-amber-300 bg-amber-500/10 p-3 text-center"><div className="text-[10px] uppercase text-amber-200/70">Verdict</div><div className="text-base font-bold capitalize">{d.verdict.replace("_", " ")}</div><div className="text-[11px] text-slate-300">evidence strength {inv.strength?.band}</div></div>
        </div>
      </div>
      {ex && (
        <div className="mt-3 rounded-md border border-[#3a2c1e] bg-black/25 p-2 text-xs"><div className="font-semibold text-amber-200">{ex.title}</div><div className="text-slate-300">{ex.how}</div>
          {ex.table && <div className="mt-1 max-h-40 overflow-auto"><table className="w-full font-mono text-[11px]"><tbody>{ex.table.rows.map((r, i) => <tr key={i} className={String(r[r.length - 1]).includes("anomaly") ? "bg-red-500/10" : ""}>{r.map((c, j) => <td key={j} className="px-2 py-0.5">{c}</td>)}</tr>)}</tbody></table></div>}</div>
      )}
      <p className="mt-2 text-[11px] text-slate-400"><i className="mr-1 inline-block h-0.5 w-5 bg-emerald-400 align-middle" />supports <i className="ml-3 mr-1 inline-block h-0 w-5 border-t-2 border-dashed border-amber-400 align-middle" />challenges. Links show which cited evidence the Adjudicator relied on and which Skeptic concerns it had to weigh; they are not an independent causal model.</p>
    </Panel>
  );
}
