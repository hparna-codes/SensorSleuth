import { cached } from "@/lib/cache";
import { fetchWithRetry } from "@/lib/http";

export const runtime = "nodejs";

interface Place { label: string; lat: number; lon: number }

/** City name or postal code -> coordinates. Open-Meteo geocoding first, OpenStreetMap Nominatim as fallback (both keyless). */
async function geocode(q: string): Promise<Place[]> {
  const om = await fetchWithRetry(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json`, {}, { retries: 1, timeoutMs: 8000 })
    .then((r) => r.json() as Promise<{ results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number }[] }>)
    .catch(() => ({ results: undefined }));
  if (om.results?.length) return om.results.map((r) => ({ label: [r.name, r.admin1, r.country].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude }));
  const nm = await fetchWithRetry(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=5`, { headers: { "User-Agent": "SensorSleuth-hackathon-demo" } }, { retries: 1, timeoutMs: 8000 })
    .then((r) => r.json() as Promise<{ display_name: string; lat: string; lon: string }[]>)
    .catch(() => []);
  return nm.map((r) => ({ label: r.display_name.split(", ").slice(0, 3).join(", "), lat: Number(r.lat), lon: Number(r.lon) }));
}

export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2) return Response.json({ error: "Enter a city or postal code" }, { status: 400 });
  const places = await cached(`geo:${q.toLowerCase()}`, 24 * 3600_000, () => geocode(q));
  if (!places.length) return Response.json({ error: `No place found for "${q}"` }, { status: 404 });
  return Response.json({ places });
}
