import { HOUR } from "@/lib/detect";
import { mad, median, pearson, round } from "@/lib/detect/stats";
import { fetchHourly, getLocationSensors } from "@/lib/openaq/client";
export const runtime = "nodejs";
export const maxDuration = 60;

const WANTED = new Set([1, 19, 7, 10, 8, 9]); // pm10, pm1, no2, o3, co, so2

/** Did other pollutants at the SAME station move with the PM2.5 anomaly? Deterministic window statistics, no LLM. */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const loc = Number(sp.get("locationId")), sid = Number(sp.get("sensorId")), start = Number(sp.get("start")), end = Number(sp.get("end"));
  if (![loc, sid, start, end].every(Number.isFinite)) return Response.json({ error: "locationId, sensorId, start, end required" }, { status: 400 });
  try {
    const from = Math.min(start - 30 * 24 * HOUR, end - 30 * 24 * HOUR), to = end + 12 * HOUR;
    const sensors = await getLocationSensors(loc);
    const others = sensors.filter((s) => WANTED.has(s.parameterId));
    const pm = await fetchHourly(sid, from, to);
    const pmMap = new Map(pm.map((r) => [r.t, r.v]));
    const rows = await Promise.all(others.map(async (s) => {
      const series = await fetchHourly(s.sensorId, from, to).catch(() => []);
      const win = series.filter((r) => r.t >= start && r.t <= end).map((r) => r.v);
      const base = series.filter((r) => r.t < start && r.t >= start - 48 * HOUR).map((r) => r.v);
      const xs: number[] = [], ys: number[] = [];
      for (const r of series) { const v = pmMap.get(r.t); if (v !== undefined && !(r.t >= start && r.t <= end)) { xs.push(v); ys.push(r.v); } }
      const med = median(base), m = Math.max(mad(base, med), 1e-9);
      const meanWin = win.length ? win.reduce((a, b) => a + b, 0) / win.length : NaN;
      const z = win.length && base.length >= 12 ? (0.6745 * (meanWin - med)) / m : NaN;
      const c = pearson(xs, ys);
      return { parameter: s.parameter, units: s.units, readingsInWindow: win.length, baselineMedian: round(med, 3), windowMean: round(meanWin, 3), windowZ: round(z, 1), correlationOutsideWindow: round(c), pairedObs: xs.length, movedWithPm25: Number.isFinite(z) ? Math.abs(z) >= 3.5 : null };
    }));
    return Response.json({ available: sensors.map((s) => s.parameter), rows });
  } catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
