import { sharedStoreEnabled } from "@/lib/store";
export const runtime = "nodejs";

/** Deployment health probe: reports configuration presence only, never values. */
export async function GET() {
  const llm = process.env.ANTHROPIC_API_KEY ? "anthropic" : process.env.GEMINI_API_KEY ? "gemini" : null;
  const ok = !!process.env.OPENAQ_API_KEY && !!llm;
  return Response.json({ ok, openaq: !!process.env.OPENAQ_API_KEY, llm, sharedStore: sharedStoreEnabled, time: new Date().toISOString() }, { status: ok ? 200 : 503 });
}
