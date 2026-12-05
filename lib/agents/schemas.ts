import { z } from "zod";

const finding = z.object({ claim: z.string(), source_metric: z.string() });

export const NeighborOut = z.object({
  assessment: z.enum(["corroborated", "isolated", "mixed", "insufficient_data"]),
  reasoning: z.string(),
  findings: z.array(finding).max(6),
});

export const HistoricalOut = z.object({
  assessment: z.enum(["typical", "unusual", "insufficient_data"]),
  reasoning: z.string(),
  findings: z.array(finding).max(6),
});

export const HypothesisName = z.enum(["real_event", "sensor_fault", "data_gap", "calibration_drift"]);
export const InvestigatorOut = z.object({
  hypotheses: z
    .array(
      z.object({
        name: HypothesisName,
        likelihood: z.enum(["low", "medium", "high"]),
        evidence_for: z.array(z.string()).max(4),
        evidence_against: z.array(z.string()).max(4),
      })
    )
    .min(1)
    .max(4),
});

export const SkepticOut = z.object({
  leading_claim: z.string(),
  verdict_robustness: z.enum(["robust", "fragile", "unclear"]),
  concerns: z.array(z.object({ concern: z.string(), severity: z.enum(["low", "medium", "high"]), source_metric: z.string() })).max(5),
});

export const AdjudicatorOut = z.object({
  verdict: z.enum(["real_event", "sensor_fault", "data_gap", "inconclusive"]),
  confidence: z.number().min(0).max(1),
  summary: z.string(),
  evidence: z.array(finding).min(1).max(8),
  alternatives: z.array(z.object({ name: HypothesisName, status: z.enum(["favored", "plausible", "unlikely"]), reason: z.string() })).max(4).default([]),
  caveats: z.array(z.string()).max(4).default([]),
});

export type SkepticOut = z.infer<typeof SkepticOut>;
export type NeighborOut = z.infer<typeof NeighborOut>;
export type HistoricalOut = z.infer<typeof HistoricalOut>;
export type InvestigatorOut = z.infer<typeof InvestigatorOut>;
export type AdjudicatorOut = z.infer<typeof AdjudicatorOut>;
