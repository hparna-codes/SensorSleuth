import { detectAll, HOUR } from "@/lib/detect";
import { fetchHourly } from "@/lib/openaq/client";
import { reliabilityOf } from "@/lib/pipeline/evidence";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const id = Number(sp.get("sensorId"));
  if (!Number.isFinite(id)) return Response.json({ error: "sensorId required" }, { status: 400 });
  const to = Date.now(), from = to - 30 * 24 * HOUR;
  try {
    const readings = await fetchHourly(id, from, to);
    const anomalies = detectAll(readings);
    return Response.json({ readings, anomalies, reliability: reliabilityOf(sp.get("name") ?? String(id), false, readings, anomalies, 30 * 24) });
  } catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
