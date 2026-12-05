/** Structured one-line JSON server logs (visible in Vercel logs). Never pass secrets or full request bodies. */
export function log(event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
}
