import { CITIES, DEFAULT_CITY, type CityKey } from "@/lib/city";
import { findSensorsNear, hasRecentHourly } from "@/lib/openaq/client";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const qLat = Number(sp.get("lat")), qLon = Number(sp.get("lon"));
  const custom = Number.isFinite(qLat) && Number.isFinite(qLon) && sp.get("lat") !== null;
  const c = (sp.get("city") ?? DEFAULT_CITY) as CityKey;
  const city = custom ? { name: sp.get("label") ?? "Searched location", lat: qLat, lon: qLon } : CITIES[c];
  if (!city) return Response.json({ error: "unknown city" }, { status: 400 });
  try {
    const now = Date.now();
    const all = await findSensorsNear(city.lat, city.lon, 25);
    const active = all.filter((s) => s.datetimeLast && now - Date.parse(s.datetimeLast) <= 3 * 864e5);
    const strict = active.filter((s) => s.datetimeFirst && now - Date.parse(s.datetimeFirst) >= 30 * 864e5);
    const pool = strict.length ? strict : active; // search fallback: still usable if history is shorter than 30 d
    // Probe the nearest stations for hourly data (some providers publish daily summaries only) and hide those that have none.
    const head = custom ? pool.slice(0, 12) : []; // only probe when the user searched a place; the default city list is unprobed to save requests
    const flags: boolean[] = [];
    for (let i = 0; i < head.length; i += 4) flags.push(...(await Promise.all(head.slice(i, i + 4).map((s) => hasRecentHourly(s.sensorId)))));
    const hidden = flags.filter((f) => !f).length;
    const sensors = [...head.filter((_, i) => flags[i]), ...pool.slice(head.length)];
    return Response.json({ city: city.name, sensors, note: sensors.length === 0 ? "No active PM2.5 sensors with hourly data within 25 km (OpenAQ search radius limit)." : [strict.length ? "" : "Few sensors here have 30 days of history; results may be thinner.", hidden ? `${hidden} nearby station(s) hidden because they publish no hourly data.` : ""].filter(Boolean).join(" ") || undefined });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
