import { z } from "zod";
import { callJson, MODELS } from "@/lib/agents/llm";
import { clientIp } from "@/lib/ratelimit";
import { sharedLimit } from "@/lib/store";
import { log } from "@/lib/log";
export const runtime = "nodejs";
export const maxDuration = 60;

const Out = z.object({ answer: z.string(), cites: z.array(z.string()).max(8) });

export async function POST(req: Request) {
  const rl = await sharedLimit(`ask:${clientIp(req)}`, 20, 10 * 60_000);
  if (!rl.ok) { log("ratelimit.block", { route: "ask" }); return Response.json({ error: `Too many questions. Try again in ${rl.retryAfterS}s.` }, { status: 429, headers: { "Retry-After": String(rl.retryAfterS) } }); }
  if (!(await sharedLimit("daily", 400, 24 * 3600_000)).ok) return Response.json({ error: "The daily question budget for this demo has been used up." }, { status: 429 });
  const { question, context } = (await req.json().catch(() => ({}))) as { question?: string; context?: Record<string, unknown> };
  if (!question || question.length > 400 || !context) return Response.json({ error: "question (<=400 chars) and context required" }, { status: 400 });
  const ctx = JSON.stringify(context);
  if (ctx.length > 60_000) return Response.json({ error: "context too large" }, { status: 413 });
  try {
    const { data } = await callJson(MODELS.investigator,
      `You answer questions about ONE specific air-quality investigation, using ONLY the JSON "context" provided. Never use outside knowledge about this sensor or place. If the context does not contain the answer, say exactly what is missing. Quote numbers exactly as given. In "cites", list the exact keys of context.metrics (or names of context sections such as "skeptic", "strength", "reliability", "anomalies", "propagation") that support your answer. Keep answers under 120 words. Schema: {"answer":string,"cites":[string]}`,
      JSON.stringify({ question, context }), Out);
    const keys = new Set([...Object.keys((context.metrics as Record<string, unknown>) ?? {}), ...Object.keys(context)]);
    return Response.json({ answer: data.answer, cites: data.cites.map((c) => ({ key: c, verified: keys.has(c) })) });
  } catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
