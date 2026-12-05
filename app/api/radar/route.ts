import { findStationsInBbox } from "@/lib/openaq/client";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams.get("bbox")?.split(",").map(Number) ?? [];
  if (p.length !== 4 || p.some((x) => !Number.isFinite(x))) return Response.json({ error: "bbox=minLon,minLat,maxLon,maxLat required" }, { status: 400 });
  // keep requests small: clamp the box to at most ~6 degrees on a side
  const [a, b, c, d] = p;
  const cx = (a + c) / 2, cy = (b + d) / 2;
  const box: [number, number, number, number] = [Math.max(a, cx - 3), Math.max(b, cy - 3), Math.min(c, cx + 3), Math.min(d, cy + 3)];
  try {
    const stations = await findStationsInBbox(box);
    return Response.json({ stations: stations.map((s) => ({ sensorId: s.sensorId, locationId: s.locationId, name: s.name, lat: s.lat, lon: s.lon, last: s.datetimeLast, provider: s.provider, monitor: s.monitor })), clamped: box.some((x, i) => x !== p[i]) });
  } catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
