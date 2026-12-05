import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { fetchWithRetry } from "../http";

const GEMINI = !!process.env.GEMINI_API_KEY && !process.env.ANTHROPIC_API_KEY;
export const MODELS = GEMINI
  ? { investigator: process.env.INVESTIGATOR_MODEL ?? "gemini-flash-latest", adjudicator: process.env.ADJUDICATOR_MODEL ?? "gemini-flash-latest" }
  : { investigator: process.env.INVESTIGATOR_MODEL ?? "claude-haiku-5-5", adjudicator: process.env.ADJUDICATOR_MODEL ?? "claude-sonnet-5-5" };

const GEMINI_CHAIN = [...new Set([MODELS.investigator, "gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"])];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Each Gemini model has its own rate-limit bucket: on 429/5xx fall through to the next model immediately, then retry the chain once after a short pause. */
async function askGemini(model: string, system: string, messages: Anthropic.MessageParam[]): Promise<string> {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content) }] })),
    generationConfig: { responseMimeType: "application/json", maxOutputTokens: 1500, temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
  });
  const chain = [model, ...GEMINI_CHAIN.filter((m) => m !== model)];
  let last = "no response";
  for (let round = 0; round < 3; round++) {
    for (const m of chain) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 18_000);
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: "POST", signal: ctrl.signal, body,
          headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
        });
        if (res.ok) {
          const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
          const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
          if (text) return text;
          last = `${m}: empty response`;
        } else last = `${m}: HTTP ${res.status}`;
      } catch (e) {
        last = `${m}: ${e instanceof Error ? e.message : e}`;
      } finally {
        clearTimeout(timer);
      }
    }
    await sleep(1500 * (round + 1));
  }
  throw new Error(`Gemini unavailable (${last})`);
}

let client: Anthropic | null = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  // SDK retries 408/409/429/5xx with exponential backoff and honours Retry-After.
  return (client ??= new Anthropic({ maxRetries: 4, timeout: 45_000 }));
}

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in model output");
  return JSON.parse(text.slice(start, end + 1));
}

async function ask(model: string, system: string, messages: Anthropic.MessageParam[]): Promise<string> {
  if (GEMINI) return askGemini(model, system, messages);
  const res = await getClient().messages.create({ model, max_tokens: 1500, system, messages });
  return res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}

/**
 * Call a model expecting a JSON object matching `schema`.
 * On invalid JSON / schema failure, makes ONE repair attempt showing the model its error.
 */
export async function callJson<S extends z.ZodTypeAny>(
  model: string,
  system: string,
  user: string,
  schema: S
): Promise<{ data: z.infer<S>; repaired: boolean }> {
  const sys = `${system}\n\nRespond with ONLY a single JSON object, no markdown fences, no prose.`;
  const first = await ask(model, sys, [{ role: "user", content: user }]);
  let problem: string;
  try {
    const parsed = schema.safeParse(extractJson(first));
    if (parsed.success) return { data: parsed.data, repaired: false };
    problem = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const second = await ask(model, sys, [
    { role: "user", content: user },
    { role: "assistant", content: first },
    { role: "user", content: `That output was invalid (${problem}). Return the corrected JSON object only.` },
  ]);
  const parsed = schema.parse(extractJson(second)); // throws if still invalid -> caller falls back
  return { data: parsed, repaired: true };
}
