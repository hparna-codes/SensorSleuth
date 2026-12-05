// Usage: OPENAQ_API_KEY=... node scripts/survey.mjs
// Counts PM2.5 locations per candidate city with >=30d history and recent data.
const cities = { delhi: [28.6139, 77.209], london: [51.5074, -0.1278], la: [34.0522, -118.2437] };
const key = process.env.OPENAQ_API_KEY;
if (!key) throw new Error("set OPENAQ_API_KEY");
for (const [name, [lat, lon]] of Object.entries(cities)) {
  const r = await fetch(`https://api.openaq.org/v3/locations?coordinates=${lat},${lon}&radius=25000&parameters_id=2&limit=1000`, { headers: { "X-API-Key": key } });
  if (!r.ok) { console.log(name, "HTTP", r.status); continue; }
  const { results } = await r.json();
  const now = Date.now();
  const ok = results.filter((l) => l.datetimeFirst && l.datetimeLast && now - Date.parse(l.datetimeFirst.utc) > 30 * 864e5 && now - Date.parse(l.datetimeLast.utc) < 3 * 864e5);
  console.log(name, { total: results.length, withHistoryAndRecent: ok.length });
  await new Promise((r) => setTimeout(r, 1500));
}
