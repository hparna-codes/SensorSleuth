import { detectAll, HOUR } from "../detect";
import { fetchHourly, findSensorsNear, seriesMeta } from "../openaq/client";
import { log } from "../log";
import { adjudicator, historicalAgent, investigatorAgent, neighborAgent, skepticAgent } from "../agents";
import type { AdjudicatorOut, HistoricalOut, NeighborOut } from "../agents/schemas";
import type { Anomaly, Reading, SensorInfo } from "../types";
import { createHash } from "node:crypto";
import { MODELS } from "../agents/llm";
import { buildEvidence, pickPrimary, referenceVerdict, reliabilityOf, type Check, type Reference, type Metrics, type NeighborData, type Reliability, type Strength } from "./evidence";

export type StepId = "fetch" | "detect" | "neighbor" | "historical" | "investigator" | "skeptic" | "adjudicator";
export interface ProgressEvent {
  step: StepId;
  status: "start" | "done" | "error" | "skip";
  detail?: string;
}
export interface AgentResult<T> { ok: boolean; data?: T; error?: string; repaired?: boolean; skipped?: string }

export interface Investigation {
  sensor: { sensorId: number; name: string; lat: number; lon: number };
  range: { from: number; to: number };
  series: { target: Reading[]; neighbors: { name: string; distanceKm: number; lat: number; lon: number; readings: Reading[] }[] };
  anomalies: Anomaly[];
  primary: Anomaly | null;
  metrics: Metrics | null;
  strength: Strength | null;
  checks: Check[];
  reliability: Reliability[];
  timing: { totalMs: number };
  inputs: Record<string, unknown>;
  reproducibility: { inputHash: string; models: { investigator: string; adjudicator: string }; temperature: number; reference: Reference } | null;
  reports: { neighbor?: AgentResult<unknown>; historical?: AgentResult<unknown>; investigator?: AgentResult<unknown>; skeptic?: AgentResult<unknown> };
  adjudication: (AgentResult<AdjudicatorOut> & {
    evidence?: { claim: string; source_metric: string; verified: boolean }[];
  }) | null;
  note?: string;
}

const AGENT_TIMEOUT = 60_000;
const withTimeout = <T>(p: Promise<T>, ms: number, label: string) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms / 1000}s`)), ms))]);

function skipAgent<T>(step: StepId, emit: (e: ProgressEvent) => void, reason: string): AgentResult<T> {
  emit({ step, status: "skip", detail: reason });
  log("agent.skip", { step, reason });
  return { ok: false, skipped: reason, error: reason };
}
const out = (r: AgentResult<unknown>) => r.data ?? (r.skipped ? `SKIPPED: ${r.skipped}` : "UNAVAILABLE");

type Info = { provider?: string; monitor?: boolean } | undefined;
function independence(t: Info, near: Info[]): { label: string; ok: boolean | null; detail: string } {
  const known = near.filter((n) => n?.provider);
  if (!t?.provider || !known.length) return { label: "Independent sensors", ok: null, detail: "Provider information was not available, so independence cannot be assessed." };
  const same = known.filter((n) => n!.provider === t.provider).length;
  const providers = [...new Set([t.provider, ...known.map((n) => n!.provider)])];
  return {
    label: "Independent sensors",
    ok: same < known.length,
    detail: same === known.length
      ? `All ${known.length} neighbours report through the same provider as the target (${t.provider}), so they may share network, firmware or calibration. Agreement is weaker evidence than it looks.`
      : `${known.length - same} of ${known.length} neighbours come from a different provider than the target (${providers.join(", ")}); ${same} share its provider (${t.provider}).`,
  };
}
function instruments(t: Info, near: Info[]): { label: string; ok: boolean | null; detail: string } {
  const all = [t, ...near].filter((x): x is NonNullable<Info> => !!x && x.monitor !== undefined);
  if (!all.length) return { label: "Instrument type", ok: null, detail: "OpenAQ did not classify these stations (regulatory monitor vs other sensor)." };
  const mon = all.filter((x) => x.monitor).length;
  return { label: "Instrument type", ok: true, detail: `OpenAQ lists ${mon} of ${all.length} stations as regulatory-grade monitors and ${all.length - mon} as other (e.g. low-cost) sensors. OpenAQ distributes station measurements, not model output.` };
}

async function runAgent<T>(
  step: StepId,
  emit: (e: ProgressEvent) => void,
  fn: () => Promise<{ data: T; repaired: boolean }>
): Promise<AgentResult<T>> {
  emit({ step, status: "start" });
  try {
    const t0 = Date.now();
    const r = await withTimeout(fn(), AGENT_TIMEOUT, step);
    log("agent.done", { step, ms: Date.now() - t0, repaired: r.repaired });
    emit({ step, status: "done", detail: r.repaired ? "output repaired after one retry" : undefined });
    return { ok: true, data: r.data, repaired: r.repaired };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log("agent.error", { step, error });
    emit({ step, status: "error", detail: error });
    return { ok: false, error };
  }
}

export async function investigate(
  input: { sensorId: number; name: string; lat: number; lon: number; from: number; to: number },
  emit: (e: ProgressEvent) => void
): Promise<Investigation> {
  const { sensorId, from, to } = input;
  const started = Date.now();
  // 1. Fetch: 30 days ending at `to` (or back to `from` if earlier) for the target + up to 5 neighbours within 10 km
  const histFrom = Math.min(from, to - 30 * 24 * HOUR);
  log("pipeline.start", { sensorId, from: new Date(from).toISOString(), to: new Date(to).toISOString() });
  emit({ step: "fetch", status: "start" });
  // 8 nearest candidates; keep the 5 nearest that actually have data in the window (drops stale / duplicate listings)
  const nearAll = await findSensorsNear(input.lat, input.lon, 10);
  const targetInfo = nearAll.find((s) => s.sensorId === sensorId);
  const cands = nearAll.filter((s: SensorInfo) => s.sensorId !== sensorId && s.datetimeLast && Date.parse(s.datetimeLast) >= from).slice(0, 8);
  const [target, ...candReadings] = await Promise.all([
    fetchHourly(sensorId, histFrom, to),
    ...cands.map((n) => fetchHourly(n.sensorId, histFrom, to).catch(() => [] as Reading[])),
  ]);
  const keep = cands.map((n, i) => ({ n, r: candReadings[i] })).filter((x) => x.r.length >= 48).slice(0, 5);
  const near = keep.map((x) => x.n);
  const nReadings = keep.map((x) => x.r);
  emit({ step: "fetch", status: "done", detail: `${target.length} target readings, ${near.length} neighbouring sensors` });

  // 2. Detect (no LLM)
  emit({ step: "detect", status: "start" });
  const anomalies = detectAll(target);
  const neighbors: NeighborData[] = near.map((info, i) => ({ info, readings: nReadings[i], anomalies: detectAll(nReadings[i]) }));
  const primary = pickPrimary(anomalies, from, to);
  emit({ step: "detect", status: "done", detail: `${anomalies.length} anomalies found (${anomalies.filter((a) => a.end >= from && a.start <= to).length} in selected range)` });

  const base: Investigation = {
    sensor: { sensorId, name: input.name, lat: input.lat, lon: input.lon },
    range: { from, to },
    series: { target, neighbors: neighbors.map((n) => ({ name: n.info.name, distanceKm: n.info.distanceKm ?? 0, lat: n.info.lat, lon: n.info.lon, readings: n.readings })) },
    anomalies, primary, metrics: null, strength: null, checks: [], adjudication: null, reports: {}, timing: { totalMs: 0 }, inputs: {}, reproducibility: null,
    reliability: [],
  };
  const spanH = Math.round((to - histFrom) / HOUR) + 1;
  base.reliability = [
    reliabilityOf(input.name, true, target, anomalies, spanH),
    ...neighbors.map((n) => reliabilityOf(n.info.name, false, n.readings, n.anomalies, spanH)),
  ];
  if (!primary || target.length < 24) {
    return { ...base, note: target.length < 24 ? (target.length === 0 ? "This station has no HOURLY readings in the selected range. Some providers publish only daily summaries to OpenAQ. Pick another station (the list hides stations known to lack hourly data) or widen the dates." : "Not enough data from this sensor in the range to investigate.") : "No anomalies detected in the selected range — nothing to investigate." };
  }

  const { metrics, neighborSummary, strength, checks: baseChecks } = buildEvidence(target, neighbors, primary, spanH);
  const metas = [seriesMeta(sensorId), ...near.map((n) => seriesMeta(n.sensorId))].filter(Boolean) as { units: string | null; duplicates: number }[];
  const badUnits = metas.filter((m) => m.units && !/^(µg\/m³|ug\/m3|μg\/m³)$/i.test(m.units));
  const dupes = metas.reduce((s, m) => s + m.duplicates, 0);
  const checks = [
    { label: "Units", ok: metas.length === 0 ? null : badUnits.length === 0, detail: badUnits.length ? `Unexpected units reported: ${[...new Set(badUnits.map((m) => m.units))].join(", ")}. Values were NOT converted.` : `All ${metas.length} series report µg/m³ (read from the OpenAQ response, not assumed).` },
    { label: "Duplicate timestamps", ok: dupes === 0, detail: dupes ? `${dupes} duplicate hourly rows were collapsed (last value kept).` : "No duplicate hourly rows in any series." },
    ...baseChecks.filter((c) => c.label !== "Independent sensors" && c.label !== "Measured, not modelled"),
    independence(targetInfo, near),
    instruments(targetInfo, near),
  ];
  log("pipeline.evidence", { sensorId, anomaly: primary.type, strength: strength.band });

  // 3. Agents in parallel (Haiku)
  const pick = (prefix: string) => Object.fromEntries(Object.entries(metrics).filter(([k]) => k.startsWith(prefix)));
  // Conditional routing: the orchestrator only invokes agents that have something to work with.
  const repN = Number(metrics["neighbors.reporting_in_window"] ?? 0);
  const histN = Number(metrics["history.n_readings"] ?? 0);
  const nbIn = { summary: neighborSummary, metrics: { ...pick("neighbor"), ...pick("anomaly") } };
  const hiIn = { ...pick("history"), ...pick("anomaly"), ...pick("target") };
  const invIn = { ...pick("anomaly"), ...pick("target") };
  const [nb, hi, inv] = await Promise.all([
    repN === 0
      ? Promise.resolve(skipAgent<NeighborOut>("neighbor", emit, "no neighbouring sensor reported during the anomaly window"))
      : runAgent("neighbor", emit, () => neighborAgent(metrics, nbIn)),
    histN < 48
      ? Promise.resolve(skipAgent<HistoricalOut>("historical", emit, `only ${histN} readings of history available (need 48)`))
      : runAgent("historical", emit, () => historicalAgent(metrics, hiIn)),
    runAgent("investigator", emit, () => investigatorAgent(metrics, invIn)),
  ]);

  // 3b. Skeptic challenges the leading view of the three agents
  const sk = await runAgent("skeptic", emit, () =>
    skepticAgent(metrics, { neighbor: out(nb), historical: out(hi), investigator: out(inv) })
  );

  // 4. Adjudicator runs with whatever is available
  const reports = { neighbor: nb, historical: hi, investigator: inv, skeptic: sk };
  const missing = Object.entries(reports).filter(([, r]) => !r.ok && !r.skipped).map(([k]) => k);
  const adj = await runAgent("adjudicator", emit, () =>
    adjudicator(metrics, {
      neighbor: out(nb), historical: out(hi), investigator: out(inv), skeptic: out(sk),
      note: missing.length ? `Agents unavailable: ${missing.join(", ")}. Lower confidence accordingly.` : undefined,
    })
  );
  const adjudication = adj.ok
    ? { ...adj, evidence: adj.data!.evidence.map((e) => ({ ...e, verified: e.source_metric in metrics })) }
    : adj;
  return {
    ...base, metrics, strength, checks, reports, adjudication, timing: { totalMs: Date.now() - started },
    reproducibility: { inputHash: createHash("sha256").update(JSON.stringify(Object.entries(metrics).sort(([x], [y]) => (x < y ? -1 : 1)))).digest("hex").slice(0, 16), models: { investigator: MODELS.investigator, adjudicator: MODELS.adjudicator }, temperature: 0, reference: referenceVerdict(primary, metrics) },
    inputs: { neighbor: repN === 0 ? "skipped" : nbIn, historical: histN < 48 ? "skipped" : hiIn, investigator: invIn, skeptic: { note: "all metrics + the three reports above", metricCount: Object.keys(metrics).length }, adjudicator: { note: "all metrics + all four reports above", metricCount: Object.keys(metrics).length } },
  };
}
