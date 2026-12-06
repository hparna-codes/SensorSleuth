# SensorSleuth

**An AI agent team that investigates whether a sudden change in PM2.5 readings is a real pollution event, a sensor fault, or a data gap, and produces an evidence-backed incident report.**

Live demo: https://sensorsleuth.vercel.app · [Judge brief (PDF)](docs/SensorSleuth-judge-brief.pdf)

> All code in this repository was written between Dec 1 and Dec 7, 2026. No fake data: every reading comes live from OpenAQ, and every statistic is computed from those readings.

## What it does
Pick a monitoring station (or search any city / zip code, or click one on a world map). SensorSleuth fetches 30 days of hourly PM2.5 for that station and up to five neighbours within 10 km, finds anomalies with deterministic statistics, then runs a team of LLM agents that argue about the cause. The result is a verdict with the evidence behind it, every number traceable to the underlying hourly measurements.

## Architecture

```mermaid
flowchart TD
  UI[Next.js UI<br/>search · radar · 3D replay · what-if] -->|SSE| API[/api/investigate/]
  API --> RL{rate limit +<br/>daily cap}
  RL --> F[Fetch: OpenAQ v3<br/>zod-validated, retries, cache]
  F --> D[Detect, no LLM<br/>modified z-score, flat-lines, gaps, zero/negative]
  D --> E[Evidence builder, no LLM<br/>correlations, onset lags, history stats,<br/>evidence-strength, validity checks]
  E --> R{Orchestrator<br/>conditional routing}
  R -->|neighbours reporting| N[Neighbor Agent]
  R -->|>=48 h history| H[Historical Agent]
  R --> I[Investigator Agent]
  N --> S[Skeptic Agent<br/>challenges the others]
  H --> S
  I --> S
  S --> A[Adjudicator<br/>verdict + alternatives + caveats]
  A --> V[Citation check<br/>every source_metric must exist]
  V --> OUT[Incident report + evidence tracing]
```

### Agent contracts
All agents receive pre-computed metrics (never raw data) and must return JSON that passes a zod schema (one automatic repair retry on invalid output). Every `source_metric` an agent cites must be a key of the metrics object it was given; the UI flags any that are not.

| Agent | Input | Output (zod schema in `lib/agents/schemas.ts`) | Runs when |
|---|---|---|---|
| Neighbor | correlations, window deltas, onset lags | `assessment` corroborated / isolated / mixed / insufficient_data, findings | at least one neighbour reported during the anomaly |
| Historical | hour-of-day / weekday / 30-day percentiles | `assessment` typical / unusual / insufficient_data, findings | at least 48 hourly readings of history |
| Investigator | anomaly shape + stats | competing hypotheses (real event, sensor fault, data gap, calibration drift) with evidence for/against | always |
| Skeptic | metrics + the three reports above | `verdict_robustness`, concerns with severity and cited metric | always (after the three above) |
| Adjudicator | metrics + all reports incl. skeptic | `verdict` (real_event / sensor_fault / data_gap / **inconclusive**), `confidence`, summary, evidence, `alternatives` for every hypothesis, `caveats` | always |

Failure handling: each agent has a timeout; an agent that fails or is skipped never aborts the run. The Adjudicator is told which inputs are missing and must lower its confidence. Each step's status and duration is streamed to the UI.

### Honest uncertainty
- **Evidence strength** (Strong / Moderate / Limited) is a deterministic breakdown: anomaly strength, neighbour agreement, volume of paired data, historical unusualness, completeness. It is not a probability.
- The model's own `confidence` is shown separately and labelled *uncalibrated*.
- Validity checks list what could **not** be verified (sensor independence, reference vs low-cost instruments) instead of hiding it.
- Units are read from the OpenAQ response (not assumed); duplicate hourly rows are counted and reported.

## Features
- Investigation: verdict, competing hypotheses, Skeptic review, evidence strength breakdown, **clickable evidence tracing** (formula + the actual hourly measurements), agent activity log with raw validated outputs, propagation table (onset lag per neighbour), sensor reliability index, **sensor autopsy**, **event fingerprint + incident leaderboard**, **What-If simulator** (re-runs the deterministic detector with different thresholds / excluded neighbours / removed readings, clearly labelled as a simulation), **3D replay** (MapLibre; column height = PM2.5; speed 1x-10x), wind context (Open-Meteo weather model, labelled as modelled), cross-pollutant check, **Ask the investigation** (grounded Q&A, cited keys verified), Markdown/JSON export.
- **In-app user guide** (sidebar → User guide): quick start, how to read a result, tools tour, glossary, troubleshooting.
- Also: **evidence dependency graph** (what supports vs challenges the verdict), **investigation history** and cross-run incident similarity (stored only in the browser), inspectable **agent inputs** and outputs, anomaly filters, mobile navigation.
- Network views: **Global radar** (active OpenAQ stations anywhere), **live feed** of rule-based anomaly detections, **hotspot clusters** (stations elevated together; nothing interpolated), **compare locations**.

## Run locally
```bash
npm install
cp .env.example .env.local   # fill in OPENAQ_API_KEY and ANTHROPIC_API_KEY or GEMINI_API_KEY
npm run dev                  # http://localhost:3000
npm test                     # 25 tests: detectors, evidence builder, retry, rate limiter, tracing, orchestrator integration (mocked I/O), LLM validation/repair
npm run build
```

| Variable | Required | Purpose |
|---|---|---|
| `OPENAQ_API_KEY` | yes | OpenAQ v3 (free key at explore.openaq.org). Server-side only. |
| `ANTHROPIC_API_KEY` | one of | Claude agents (default `claude-haiku-5-5` investigators, `claude-sonnet-5-5` adjudicator) |
| `GEMINI_API_KEY` | one of | Gemini agents (used when no Anthropic key is set; falls back across Gemini models on rate limits) |
| `INVESTIGATOR_MODEL`, `ADJUDICATOR_MODEL` | no | Override models |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | no | Shared cache + rate limits (see above) |

## Deploy
`npx vercel --prod` from this folder, with the variables above set in the Vercel project (as secrets). No database is used.

## Example workflow
1. Open the app, type `Los Angeles`, press **Find nearest sensor**, then **Investigate**.
2. Watch the six steps stream in. Read the verdict, then the **Skeptic review** and **competing hypotheses**.
3. Click an evidence item to see the exact hourly measurements behind it.
4. In the 3D map press **Replay incident**; watch which stations depart from baseline, and when.
5. Open the **What-If simulator**, raise the z-threshold or exclude a neighbour, and see whether the conclusion survives.
6. Export the report (.md) from the sidebar.

## Engineering notes
- `lib/openaq` (zod-validated client, retries with exponential backoff + `Retry-After`, 429 handling, timeouts, in-memory cache), `lib/detect` (pure statistics), `lib/agents` (provider-agnostic LLM calls, schemas, prompts), `lib/pipeline` (orchestration + evidence), `app/api/*` (routes), `components/*`.
- Rate limiting: 10 investigations and 20 questions per IP per 10 minutes, plus a daily cap, per serverless instance (best effort).
- Structured JSON server logs (`lib/log.ts`) record timings and failures, never keys or request bodies.

## Operations
- `GET /api/health` reports whether the keys are configured (never their values). CI (`.github/workflows/ci.yml`) runs type-check, tests and build.
- LLM calls use temperature 0 where the provider allows it, and results are cached, to keep verdicts as repeatable as possible.
- Independence check uses OpenAQ provider data: if all neighbours report through the target's provider the app says agreement is weaker evidence.

## Reproducibility
- Detection, correlations, evidence strength and the **rule-based cross-check verdict** (`referenceVerdict` in `lib/pipeline/evidence.ts`) are deterministic: same inputs, same output. Each report shows an **input hash** of the metrics the agents saw, the model names and temperature 0.
- The LLM verdict is shown next to the rule-based one with an agree / differ flag. LLM wording can still vary between runs, so results are cached per sensor and date range.

## Optional shared storage (Supabase)
By default the cache and rate limiter are per serverless instance. To share them across instances, create a Supabase project, run `supabase/schema.sql` in the SQL editor (tables have Row Level Security on with no public policies), and set `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` (server-side only). `/api/health` reports `sharedStore: true` when it is active. Without these variables everything falls back to memory.

## Accessibility and responsiveness
Skip link, labelled controls, keyboard-operable tables and chips, visible focus outlines, status never conveyed by colour alone. Checked on a 375 px viewport with the full result on screen: no horizontal overflow; wide tables scroll inside their panel.

## Known limitations
- Some OpenAQ providers publish only daily summaries; those stations are hidden from search results and the app says so if you pick one. OpenAQ's free tier is rate-limited (about 60 requests/min); the app throttles itself and shows a clear message if the limit is hit.
- OpenAQ data is hourly and can lag; stations with sparse history give weaker evidence (shown in the strength breakdown).
- Neighbouring sensors may share a network, provider or calibration, so agreement is not independent confirmation. The app says so.
- The LLM verdict is not deterministic. Evidence strength, detection and all statistics are. Results are cached for 15 minutes per sensor and date range.
- Unless Supabase is configured, the cache and rate limiter are in memory (per instance). Investigation history lives in the user's browser (localStorage), not on a server.
- Correlation and wind coincidence never establish a pollution source.
- PM2.5 only for the investigation itself; other pollutants are used for the cross-check where the same station reports them.

## Data sources and credits
- [OpenAQ API v3](https://openaq.org): air-quality measurements (individual data providers are credited by OpenAQ)
- [Open-Meteo](https://open-meteo.com): geocoding and weather-model wind (CC BY 4.0); [OpenStreetMap Nominatim](https://nominatim.org) geocoding fallback
- [OpenFreeMap](https://openfreemap.org) vector tiles, © OpenMapTiles, © OpenStreetMap contributors; [MapLibre GL JS](https://maplibre.org)
- LLMs: Anthropic Claude via `@anthropic-ai/sdk`, or Google Gemini via REST
- Next.js, React, Tailwind CSS, Recharts, zod, Vitest, TypeScript, Vercel
