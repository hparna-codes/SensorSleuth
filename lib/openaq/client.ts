import { z } from "zod";
import { fetchWithRetry } from "../http";
import { cached } from "../cache";
import { log } from "../log";
import type { Reading, SensorInfo } from "../types";

const BASE = "https://api.openaq.org/v3";
const PM25_PARAMETER_ID = 2;
const HOUR = 3600_000;

/* ---- zod schemas for the parts of OpenAQ v3 responses we rely on (extra fields are ignored) ---- */
const Utc = z.object({ utc: z.string() });
const Loc = z.object({
  id: z.number(),
  name: z.string().nullable().optional(),
  coordinates: z.object({ latitude: z.number(), longitude: z.number() }).nullable().optional(),
  datetimeFirst: Utc.nullable().optional(),
  datetimeLast: Utc.nullable().optional(),
  provider: z.object({ name: z.string() }).nullable().optional(),
  isMonitor: z.boolean().nullable().optional(),
  sensors: z.array(z.object({ id: z.number(), parameter: z.object({ id: z.number(), name: z.string().optional(), units: z.string().optional() }) })).default([]),
});
const LocList = z.object({ results: z.array(Loc) });
const Hours = z.object({
  results: z.array(z.object({ value: z.number().nullable(), parameter: z.object({ units: z.string().optional() }).optional(), period: z.object({ datetimeFrom: Utc }) })),
});
type RawLocation = z.infer<typeof Loc>;

/** Token bucket: smooth bursts so we stay under OpenAQ free-tier limits (about 60 requests/min). */
const bucket = { tokens: 12, last: Date.now() };
async function throttle() {
  for (;;) {
    const now = Date.now();
    bucket.tokens = Math.min(12, bucket.tokens + ((now - bucket.last) / 1000) * 0.8);
    bucket.last = now;
    if (bucket.tokens >= 1) { bucket.tokens -= 1; return; }
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function oaq<S extends z.ZodTypeAny>(path: string, schema: S): Promise<z.infer<S>> {
  const key = process.env.OPENAQ_API_KEY;
  if (!key) throw new Error("OPENAQ_API_KEY is not set");
  const t0 = Date.now();
  await throttle();
  const res = await fetchWithRetry(`${BASE}${path}`, { headers: { "X-API-Key": key } }, { retries: 5, baseDelayMs: 1000 }).catch((e) => {
    if (String(e.message).includes("HTTP 429")) throw new Error("OpenAQ is rate-limiting requests right now (free tier). Wait about a minute and try again.");
    throw e;
  });
  const parsed = schema.safeParse(await res.json());
  log("openaq.request", { path: path.split("?")[0], ms: Date.now() - t0, schemaOk: parsed.success });
  if (!parsed.success) throw new Error(`OpenAQ response did not match the expected schema (${parsed.error.issues[0]?.path.join(".")}: ${parsed.error.issues[0]?.message})`);
  return parsed.data;
}

function toSensor(l: RawLocation): SensorInfo | null {
  const s = l.sensors.find((x) => x.parameter.id === PM25_PARAMETER_ID);
  if (!s || !l.coordinates) return null;
  return {
    sensorId: s.id,
    locationId: l.id,
    name: l.name ?? `Location ${l.id}`,
    lat: l.coordinates.latitude,
    lon: l.coordinates.longitude,
    datetimeFirst: l.datetimeFirst?.utc ?? null,
    datetimeLast: l.datetimeLast?.utc ?? null,
    provider: l.provider?.name,
    monitor: l.isMonitor ?? undefined,
  };
}

export function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLon - aLon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** PM2.5 sensors within radiusKm of a point (OpenAQ caps radius at 25 km). */
export async function findSensorsNear(lat: number, lon: number, radiusKm: number, limit = 1000): Promise<SensorInfo[]> {
  return cached(`near:${lat.toFixed(3)},${lon.toFixed(3)},${radiusKm},${limit}`, 10 * 60_000, async () => {
    const data = await oaq(`/locations?coordinates=${lat},${lon}&radius=${Math.round(radiusKm * 1000)}&parameters_id=${PM25_PARAMETER_ID}&limit=${limit}`, LocList);
    return data.results
      .map(toSensor)
      .filter((s): s is SensorInfo => s !== null)
      .map((s) => ({ ...s, distanceKm: haversineKm(lat, lon, s.lat, s.lon) }))
      .sort((a, b) => a.distanceKm! - b.distanceKm!);
  });
}

/** Per-sensor facts learned while fetching hourly data (used by the data-integrity checks). */
export interface SeriesMeta { units: string | null; duplicates: number }
const meta = new Map<number, SeriesMeta>();
export const seriesMeta = (sensorId: number): SeriesMeta | undefined => meta.get(sensorId);

/** Hourly PM2.5 for a sensor over [fromMs, toMs]. Max ~1000 hours per page; we page if needed. */
export async function fetchHourly(sensorId: number, fromMs: number, toMs: number): Promise<Reading[]> {
  const key = `hours:${sensorId}:${Math.floor(fromMs / HOUR)}:${Math.floor(toMs / HOUR)}`;
  return cached(key, 10 * 60_000, async () => {
    const out = new Map<number, number>();
    let units: string | null = null, dupes = 0;
    for (let page = 1; page <= 3; page++) {
      const q = `/sensors/${sensorId}/hours?datetime_from=${new Date(fromMs).toISOString()}&datetime_to=${new Date(toMs).toISOString()}&limit=1000&page=${page}`;
      const data = await oaq(q, Hours);
      for (const r of data.results) {
        if (r.value === null) continue; // missing stays missing, never becomes 0
        units ??= r.parameter?.units ?? null;
        const t = Math.floor(Date.parse(r.period.datetimeFrom.utc) / HOUR) * HOUR;
        if (out.has(t)) dupes++;
        out.set(t, r.value);
      }
      if (data.results.length < 1000) break;
    }
    meta.set(sensorId, { units, duplicates: dupes });
    return [...out.entries()].map(([t, v]) => ({ t, v })).sort((a, b) => a.t - b.t);
  });
}

/** Active PM2.5 stations inside a bounding box [minLon, minLat, maxLon, maxLat]. */
export async function findStationsInBbox(bbox: [number, number, number, number]): Promise<SensorInfo[]> {
  const b = bbox.map((x) => x.toFixed(3)).join(",");
  return cached(`bbox:${b}`, 10 * 60_000, async () => {
    const data = await oaq(`/locations?bbox=${b}&parameters_id=${PM25_PARAMETER_ID}&limit=1000`, LocList);
    const now = Date.now();
    return data.results.map(toSensor).filter((s): s is SensorInfo => s !== null && !!s.datetimeLast && now - Date.parse(s.datetimeLast) <= 3 * 864e5);
  });
}

/** All sensors (parameters) reported by one OpenAQ location. */
export async function getLocationSensors(locationId: number): Promise<{ sensorId: number; parameterId: number; parameter: string; units: string }[]> {
  return cached(`locsensors:${locationId}`, 30 * 60_000, async () => {
    const data = await oaq(`/locations/${locationId}`, LocList);
    return (data.results[0]?.sensors ?? []).map((s) => ({ sensorId: s.id, parameterId: s.parameter.id, parameter: s.parameter.name ?? String(s.parameter.id), units: s.parameter.units ?? "" }));
  });
}

/** Does this sensor publish HOURLY data recently? Some providers only publish daily summaries to OpenAQ. */
export async function hasRecentHourly(sensorId: number): Promise<boolean> {
  return cached(`hasHourly:${sensorId}`, 30 * 60_000, async () => {
    const from = new Date(Date.now() - 10 * 24 * HOUR).toISOString();
    try {
      const d = await oaq(`/sensors/${sensorId}/hours?datetime_from=${from}&limit=1`, Hours);
      return d.results.length > 0;
    } catch { return true; } // if the probe itself fails, don't hide the station
  });
}
