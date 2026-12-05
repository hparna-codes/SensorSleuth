import { callJson, MODELS } from "./llm";
import {
  AdjudicatorOut,
  HistoricalOut,
  InvestigatorOut,
  NeighborOut,
  SkepticOut,
} from "./schemas";
import type { Metrics } from "../pipeline/evidence";

const RULES = `Rules: use ONLY the numbers in the provided data; never invent values. Every finding's "source_metric" must be an exact key from the provided "metrics" object. If data is missing or thin, say so (assessment "insufficient_data").`;

const j = (x: unknown) => JSON.stringify(x);

export const neighborAgent = (metrics: Metrics, neighbors: unknown) =>
  callJson(
    MODELS.investigator,
    `You are the Neighbor Agent in an air-quality incident investigation. Decide whether nearby PM2.5 sensors showed the same change at the same time as the target sensor's anomaly. Correlations and window deltas are pre-computed. ${RULES}
Schema: {"assessment":"corroborated|isolated|mixed|insufficient_data","reasoning":string,"findings":[{"claim":string,"source_metric":string}]}`,
    j({ metrics, neighbors }),
    NeighborOut
  );

export const historicalAgent = (metrics: Metrics, history: unknown) =>
  callJson(
    MODELS.investigator,
    `You are the Historical Agent. Decide whether the target sensor's anomaly is normal for this sensor given its own 30-day history (time of day, weekday, percentiles, past anomalies). ${RULES}
Schema: {"assessment":"typical|unusual|insufficient_data","reasoning":string,"findings":[{"claim":string,"source_metric":string}]}`,
    j({ metrics, history }),
    HistoricalOut
  );

export const investigatorAgent = (metrics: Metrics, anomaly: unknown) =>
  callJson(
    MODELS.investigator,
    `You are the Investigator Agent. List competing hypotheses for the anomaly (real_event, sensor_fault, data_gap, calibration_drift) with likelihood and evidence for/against each, based only on the anomaly shape and stats provided. Include at least real_event and sensor_fault. ${RULES}
Schema: {"hypotheses":[{"name":"real_event|sensor_fault|data_gap|calibration_drift","likelihood":"low|medium|high","evidence_for":[string],"evidence_against":[string]}]}`,
    j({ metrics, anomaly }),
    InvestigatorOut
  );

export const skepticAgent = (metrics: Metrics, reports: unknown) =>
  callJson(
    MODELS.investigator,
    `You are the Skeptic Agent. Other agents have formed a leading conclusion about a PM2.5 anomaly. Your job is to CHALLENGE it, not to agree. Consider: are neighbouring sensors truly independent (they may share a network, provider, firmware or calibration)? Is correlation being mistaken for causation? Is the number of paired observations small? Could a regional data/timestamp problem produce synchronous changes? Is the same-direction criterion weak? Only use numbers from "metrics". ${RULES}
Schema: {"leading_claim":string,"verdict_robustness":"robust|fragile|unclear","concerns":[{"concern":string,"severity":"low|medium|high","source_metric":string}]}`,
    j({ metrics, reports }),
    SkepticOut
  );

export const adjudicator = (metrics: Metrics, reports: unknown) =>
  callJson(
    MODELS.adjudicator,
    `You are the Adjudicator. Decide whether the anomaly in PM2.5 readings is a real pollution event, a sensor fault, a data gap, or inconclusive. You receive the pre-computed "metrics" and the reports of the other agents (any may be missing if that agent failed — then lower your confidence). "inconclusive" is a valid and honest answer when evidence conflicts or is thin. The "skeptic" report challenges the leading view: weigh it, and reflect unresolved concerns in lower confidence and in "caveats". "confidence" is your qualitative judgement, NOT a calibrated probability: avoid values above 0.85 unless independence of sensors is established. For EVERY hypothesis (real_event, sensor_fault, data_gap, calibration_drift) give an entry in "alternatives" with status favored/plausible/unlikely and a one-sentence reason grounded in metrics. Cite only numbers present in "metrics"; each evidence item's "source_metric" must be an exact key from "metrics".
Schema: {"verdict":"real_event|sensor_fault|data_gap|inconclusive","confidence":0-1,"summary":string (2-4 sentences),"evidence":[{"claim":string,"source_metric":string}],"alternatives":[{"name":"real_event|sensor_fault|data_gap|calibration_drift","status":"favored|plausible|unlikely","reason":string}],"caveats":[string]}`,
    j({ metrics, reports }),
    AdjudicatorOut
  );
