import type { Investigation } from "./pipeline";

/** Investigation memory kept in THIS browser only (localStorage). Nothing is sent to a server. */
export interface HistoryItem {
  id: string; savedAt: number; sensorId: number; name: string; lat: number; lon: number; from: number; to: number;
  verdict: string | null; band: string | null; overall: number | null;
  type: string | null; start: number | null; hours: number | null;
  fp: { magnitude: number; duration: number; riseRate: number } | null;
}
const KEY = "sensorsleuth.history.v1";

export function loadHistory(): HistoryItem[] {
  if (typeof window === "undefined") return [];
  try { return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as HistoryItem[]).sort((a, b) => b.savedAt - a.savedAt); } catch { return []; }
}

export function saveInvestigation(inv: Investigation, fp: HistoryItem["fp"]) {
  if (typeof window === "undefined" || !inv.primary) return;
  const id = `${inv.sensor.sensorId}|${inv.primary.type}|${inv.primary.start}`;
  const item: HistoryItem = {
    id, savedAt: Date.now(), sensorId: inv.sensor.sensorId, name: inv.sensor.name, lat: inv.sensor.lat, lon: inv.sensor.lon, from: inv.range.from, to: inv.range.to,
    verdict: inv.adjudication?.data?.verdict ?? null, band: inv.strength?.band ?? null, overall: inv.strength?.overall ?? null,
    type: inv.primary.type, start: inv.primary.start, hours: inv.primary.hours, fp,
  };
  const rest = loadHistory().filter((h) => h.id !== id);
  try { localStorage.setItem(KEY, JSON.stringify([item, ...rest].slice(0, 50))); } catch { /* storage full or disabled: memory is optional */ }
}

export function removeHistory(id: string) { try { localStorage.setItem(KEY, JSON.stringify(loadHistory().filter((h) => h.id !== id))); } catch { /* ignore */ } }
export function clearHistory() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
