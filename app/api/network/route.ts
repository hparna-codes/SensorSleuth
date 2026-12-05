import { cached } from "@/lib/cache";
import { detectAll, HOUR } from "@/lib/detect";
import { fetchHourly, findSensorsNear } from "@/lib/openaq/client";
export const runtime = "nodejs";
export const maxDuration = 120;

/** Snapshot of the nearest active stations: latest value, 24 h mean, anomalies detected in the last 72 h. Deterministic, no LLM. */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const lat = Number(sp.get("lat")), lon = Number(sp.get("lon")), n = Math.min(30, Number(sp.get("n") ?? 24));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return Response.json({ error: "lat, lon required" }, { status: 400 });
  try {
    const out = await cached(`net:${lat.toFixed(2)},${lon.toFixed(2)},${n}`, 5 * 60_000, async () => {
      const now = Date.now();
      const near = (await findSensorsNear(lat, lon, 25)).filter((s) => s.datetimeLast && now - Date.parse(s.datetimeLast) <= 3 * 864e5).slice(0, n + 12); // a few spare: stations without hourly data are dropped below
      const rows: unknown[] = [];
      for (let i = 0; i < near.length; i += 6) {
        const part = await Promise.all(near.slice(i, i + 6).map(async (s) => {
          const series = await fetchHourly(s.sensorId, now - 72 * HOUR, now).catch(() => []);
          if (!series.length) return null;
          const last = series[series.length - 1];
          const day = series.filter((r) => r.t > last.t - 24 * HOUR).map((r) => r.v);
          const anomalies = detectAll(series).filter((a) => a.type !== "gap" || a.hours >= 6);
          return { sensorId: s.sensorId, locationId: s.locationId, name: s.name, lat: s.lat, lon: s.lon, distanceKm: s.distanceKm, latest: last.v, latestT: last.t, mean24: day.reduce((a, b) => a + b, 0) / day.length, hours: series.length, anomalies };
        }));
        rows.push(...part.filter(Boolean));
      }
      return { fetchedAt: now, rows: (rows as unknown[]).slice(0, n) };
    });
    return Response.json(out);
  } catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
