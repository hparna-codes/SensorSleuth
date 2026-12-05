import type { Investigation } from "./pipeline";

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

/** Markdown incident report built only from the investigation object (no new LLM calls). */
export function reportMarkdown(inv: Investigation): string {
  const a = inv.primary, d = inv.adjudication?.data;
  const L: string[] = [];
  L.push(`# SensorSleuth incident report — ${inv.sensor.name}`, "", `Window: ${iso(inv.range.from)} → ${iso(inv.range.to)} · ${inv.series.target.length} hourly PM2.5 readings · ${inv.series.neighbors.length} neighbouring sensors (≤10 km)`, "");
  if (!a || !d) { L.push(inv.note ?? "No adjudicated finding.", ""); return L.join("\n"); }
  L.push("## What happened", `A ${a.type.replace("_", " ")} lasting ${a.hours} h starting ${iso(a.start)}.`, "", "## Verdict", `**${d.verdict.replace("_", " ")}** — evidence strength **${inv.strength?.band}** (${inv.strength?.overall}); model-stated confidence ${Math.round(d.confidence * 100)}% (uncalibrated).`, "", d.summary, "");
  L.push("## Hypotheses considered", ...d.alternatives.map((h) => `- **${h.name.replace("_", " ")}** (${h.status}): ${h.reason}`), "");
  L.push("## Evidence", ...(inv.adjudication?.evidence ?? []).map((e) => `- ${e.claim} — \`${e.source_metric}\` = ${String(inv.metrics?.[e.source_metric] ?? "n/a")}${e.verified ? "" : " (metric not found!)"}`), "");
  L.push("## What remains uncertain", ...d.caveats.map((c) => `- ${c}`), ...inv.checks.filter((c) => c.ok === null).map((c) => `- Unverified: ${c.label} — ${c.detail}`), "");
  L.push("## Evidence strength breakdown", ...(inv.strength?.components ?? []).map((c) => `- ${c.label}: ${c.value === null ? "n/a" : c.value.toFixed(2)} (${c.note})`), "");
  L.push("## Suggested next steps", "- Confirm with an independent monitor from a different network or provider.", "- Review sensor maintenance logs for the target and flagged neighbours.", "- Check meteorology (wind, boundary layer) around the onset.", "", "_Data: OpenAQ. All numbers come from retrieved measurements; statistics are deterministic._");
  return L.join("\n");
}

export function download(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
