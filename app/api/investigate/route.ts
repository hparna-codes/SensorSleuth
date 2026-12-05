import { investigate, type Investigation, type ProgressEvent } from "@/lib/pipeline";
import { log } from "@/lib/log";
import { clientIp } from "@/lib/ratelimit";
import { invalidate } from "@/lib/cache";
import { sharedCached, sharedLimit } from "@/lib/store";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const sensorId = Number(p.get("sensorId"));
  const lat = Number(p.get("lat"));
  const lon = Number(p.get("lon"));
  const from = Date.parse(p.get("from") ?? "");
  const to = Date.parse(p.get("to") ?? "");
  if (![sensorId, lat, lon, from, to].every(Number.isFinite) || from >= to) {
    return Response.json({ error: "sensorId, lat, lon, from, to are required (ISO dates, from < to)" }, { status: 400 });
  }
  const ip = clientIp(req);
  const rl = await sharedLimit(`inv:${ip}`, 10, 10 * 60_000);
  if (!rl.ok) {
    log("ratelimit.block", { route: "investigate" });
    const body = `event: fatal\ndata: ${JSON.stringify({ error: `Too many investigations from your address. Try again in ${rl.retryAfterS}s.` })}\n\n`;
    return new Response(body, { status: 429, headers: { "Content-Type": "text/event-stream", "Retry-After": String(rl.retryAfterS) } });
  }
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (event: string, data: unknown) => ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const key = `inv:${sensorId}|${p.get("from")}|${p.get("to")}`;
      try {
        let ran = false;
        const t0 = Date.now();
        const isDegraded = (r: Investigation) => (r.adjudication ? !r.adjudication.ok || Object.values(r.reports).some((x) => x && !x.ok && !x.skipped) : false);
        const { value: run, hit } = await sharedCached(key, 15 * 60_000, async () => {
          ran = true;
          if (!(await sharedLimit("daily", 400, 24 * 3600_000)).ok) throw new Error("The daily investigation budget for this demo has been used up. Try again tomorrow.");
          const events: ProgressEvent[] = [];
          const result = await investigate(
            { sensorId, name: p.get("name") ?? `Sensor ${sensorId}`, lat, lon, from, to },
            (e) => { events.push(e); send("progress", e); }
          );
          return { events, result };
        }, (v) => !isDegraded(v.result)); // never cache a degraded run
        // cache hit: replay recorded progress so the UI behaves identically
        if (!ran) for (const e of run.events) send("progress", e);
        const r: Investigation = run.result;
        if (isDegraded(r)) invalidate(key); // memory cache must not keep a degraded run either
        log("investigate.done", { sensorId, cacheHit: hit, ms: Date.now() - t0, degraded: isDegraded(r) });
        send("result", r);
      } catch (e) {
        send("fatal", { error: e instanceof Error ? e.message : String(e) });
      } finally {
        ctrl.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
