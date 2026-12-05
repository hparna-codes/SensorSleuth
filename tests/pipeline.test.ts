import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const H = 3600_000;
const T0 = Date.UTC(2026, 0, 1);
const N = 240;
const base = (i: number) => 20 + ((i * 7) % 5) - 2;
const mk = (spike: boolean) => Array.from({ length: N }, (_, i) => ({ t: T0 + i * H, v: spike && (i === 200 || i === 201) ? 130 : base(i) }));
const info = (id: number, provider: string) => ({ sensorId: id, locationId: id, name: `S${id}`, lat: 1, lon: 1, datetimeFirst: "2026-01-01T00:00:00Z", datetimeLast: "2026-01-11T00:00:00Z", distanceKm: id, provider, monitor: id === 1 });

let neighborReadings: Record<number, ReturnType<typeof mk>> = {};
vi.mock("../lib/openaq/client", () => ({
  findSensorsNear: vi.fn(async () => [info(1, "AirNow"), info(2, "AirNow"), info(3, "PurpleAir")]),
  fetchHourly: vi.fn(async (id: number) => (id === 1 ? mk(true) : neighborReadings[id] ?? [])),
  seriesMeta: vi.fn(() => ({ units: "µg/m³", duplicates: 0 })),
}));

const calls: Record<string, unknown[]> = {};
let failInvestigator = false;
const ok = <T,>(data: T) => ({ data, repaired: false });
vi.mock("../lib/agents", () => ({
  neighborAgent: vi.fn(async (_m, x) => { (calls.neighbor ??= []).push(x); return ok({ assessment: "corroborated", reasoning: "r", findings: [] }); }),
  historicalAgent: vi.fn(async (_m, x) => { (calls.historical ??= []).push(x); return ok({ assessment: "unusual", reasoning: "r", findings: [] }); }),
  investigatorAgent: vi.fn(async () => { if (failInvestigator) throw new Error("boom"); return ok({ hypotheses: [{ name: "real_event", likelihood: "high", evidence_for: [], evidence_against: [] }] }); }),
  skepticAgent: vi.fn(async (_m, x) => { (calls.skeptic ??= []).push(x); return ok({ leading_claim: "c", verdict_robustness: "fragile", concerns: [] }); }),
  adjudicator: vi.fn(async (_m, x) => { (calls.adjudicator ??= []).push(x); return ok({ verdict: "real_event", confidence: 0.7, summary: "s", evidence: [{ claim: "ok", source_metric: "anomaly.extreme" }, { claim: "bad", source_metric: "made.up.metric" }], alternatives: [], caveats: [] }); }),
}));

const run = async () => {
  const { investigate } = await import("../lib/pipeline");
  const events: { step: string; status: string; detail?: string }[] = [];
  const res = await investigate({ sensorId: 1, name: "S1", lat: 1, lon: 1, from: T0 + 150 * H, to: T0 + N * H }, (e) => events.push(e));
  return { res, events };
};

beforeEach(() => { for (const k of Object.keys(calls)) delete calls[k]; failInvestigator = false; neighborReadings = { 2: mk(true), 3: mk(false) }; });

describe("orchestrator (integration, mocked I/O)", () => {
  it("runs detect -> parallel agents -> skeptic -> adjudicator, hands outputs forward and flags unverifiable citations", async () => {
    const { res, events } = await run();
    expect(res.primary?.type).toBe("spike");
    const order = events.filter((e) => e.status === "done").map((e) => e.step);
    expect(order.indexOf("skeptic")).toBeGreaterThan(Math.max(order.indexOf("neighbor"), order.indexOf("historical"), order.indexOf("investigator")));
    expect(order.at(-1)).toBe("adjudicator");
    expect(JSON.stringify(calls.skeptic![0])).toContain("corroborated"); // skeptic received the neighbour agent's real output
    expect(JSON.stringify(calls.adjudicator![0])).toContain("fragile"); // adjudicator received the skeptic's output
    const ev = res.adjudication!.evidence!;
    expect(ev.find((e) => e.source_metric === "anomaly.extreme")!.verified).toBe(true);
    expect(ev.find((e) => e.source_metric === "made.up.metric")!.verified).toBe(false);
    expect(res.checks.find((c) => c.label === "Units")!.ok).toBe(true);
    expect(res.checks.find((c) => c.label === "Independent sensors")!.ok).toBe(true); // one neighbour from another provider
    expect(res.timing.totalMs).toBeGreaterThanOrEqual(0);
  });

  it("skips the Neighbor agent when no neighbour has data, and says why", async () => {
    neighborReadings = {};
    const { res, events } = await run();
    expect(events.find((e) => e.step === "neighbor" && e.status === "skip")?.detail).toMatch(/no neighbouring/);
    expect(calls.neighbor).toBeUndefined();
    expect(res.reports.neighbor?.skipped).toBeTruthy();
    expect(JSON.stringify(calls.adjudicator![0])).toContain("SKIPPED");
    expect(res.adjudication?.ok).toBe(true);
  });

  it("still adjudicates when an agent fails, and tells the adjudicator", async () => {
    failInvestigator = true;
    const { res, events } = await run();
    expect(res.reports.investigator?.ok).toBe(false);
    expect(events.some((e) => e.step === "investigator" && e.status === "error")).toBe(true);
    expect(res.adjudication?.ok).toBe(true);
    expect(JSON.stringify(calls.adjudicator![0])).toMatch(/Agents unavailable: investigator/);
  });
});

describe("callJson (validation + one repair retry)", () => {
  const schema = z.object({ a: z.number() });
  const reply = (text: string) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
  beforeEach(() => { vi.resetModules(); vi.stubEnv("GEMINI_API_KEY", "test"); vi.stubEnv("ANTHROPIC_API_KEY", ""); });

  it("repairs invalid output once", async () => {
    const f = vi.fn().mockResolvedValueOnce(reply("definitely not json")).mockResolvedValueOnce(reply('{"a": 3}'));
    vi.stubGlobal("fetch", f);
    const { callJson } = await import("../lib/agents/llm");
    const r = await callJson("gemini-flash-latest", "sys", "user", schema);
    expect(r).toEqual({ data: { a: 3 }, repaired: true });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("rejects when the repair is still invalid (caller falls back)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => reply('{"a": "nope"}')));
    const { callJson } = await import("../lib/agents/llm");
    await expect(callJson("gemini-flash-latest", "sys", "user", schema)).rejects.toThrow();
  });

  it("falls through to the next Gemini model on 429", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(reply('{"a": 1}'));
    vi.stubGlobal("fetch", f);
    const { callJson } = await import("../lib/agents/llm");
    expect((await callJson("gemini-flash-latest", "s", "u", schema)).data.a).toBe(1);
    expect(String(f.mock.calls[0][0])).not.toBe(String(f.mock.calls[1][0])); // a different model was tried
  });
});
