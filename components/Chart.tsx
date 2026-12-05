"use client";
import { CartesianGrid, Legend, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Investigation } from "@/lib/pipeline";
import type { Anomaly } from "@/lib/types";
import { TYPE_COLOR } from "./Dashboard";

const COLORS = ["#60a5fa", "#a78bfa", "#34d399", "#fbbf24", "#f472b6"];
const HOUR = 3600_000;

export default function Chart({ inv, t, focus, onT }: { inv: Investigation; t: number; focus: Anomaly | null; onT: (t: number) => void }) {
  const rows = new Map<number, Record<string, number>>();
  const put = (ts: number, k: string, v: number) => rows.set(ts, { ...(rows.get(ts) ?? { t: ts }), [k]: v });
  inv.series.target.forEach((r) => put(r.t, "target", r.v));
  inv.series.neighbors.forEach((n, i) => n.readings.forEach((r) => put(r.t, `n${i}`, r.v)));
  const all = [...rows.values()].sort((a, b) => a.t - b.t);
  const domain: [number, number] = focus ? [focus.start - 36 * HOUR, focus.end + 36 * HOUR] : [all[0]?.t ?? 0, all[all.length - 1]?.t ?? 1];
  const data = all.filter((r) => r.t >= domain[0] && r.t <= domain[1]);
  const fmt = (ts: number) => new Date(ts).toISOString().slice(5, 13).replace("T", " ") + "h";
  return (
    <div className="h-80 w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ left: 0, right: 12 }} onClick={(s: { activeLabel?: string | number }) => { if (s?.activeLabel !== undefined) onT(Number(s.activeLabel)); }}>
          <CartesianGrid stroke="#3a2c1e" />
          <XAxis dataKey="t" type="number" domain={domain} allowDataOverflow tickFormatter={fmt} stroke="#8b98a5" fontSize={11} />
          <YAxis stroke="#8b98a5" fontSize={11} width={52} label={{ value: "µg/m³", angle: -90, position: "insideLeft", fill: "#8b98a5", fontSize: 11 }} />
          <Tooltip labelFormatter={(x) => new Date(x as number).toISOString().slice(0, 16).replace("T", " ") + " UTC"} contentStyle={{ background: "#1e1812", border: "1px solid #3a2c1e" }} />
          <Legend />
          {inv.anomalies.filter((a) => a.end >= domain[0] && a.start <= domain[1]).map((a, i) => (
            <ReferenceArea key={i} x1={a.start - HOUR / 2} x2={a.end + HOUR / 2} fill={TYPE_COLOR[a.type]} fillOpacity={a === focus ? 0.4 : 0.18} stroke={TYPE_COLOR[a.type]} strokeOpacity={0.6} />
          ))}
          {inv.series.neighbors.map((n, i) => (
            <Line key={i} dataKey={`n${i}`} name={`${n.name.slice(0, 22)} (${n.distanceKm.toFixed(1)} km)`} stroke={COLORS[i % 5]} strokeWidth={1} dot={false} connectNulls={false} isAnimationActive={false} />
          ))}
          <Line dataKey="target" name={`Target: ${inv.sensor.name.slice(0, 22)}`} stroke="#f8fafc" strokeWidth={2.2} dot={false} connectNulls={false} isAnimationActive={false} />
          {t >= domain[0] && t <= domain[1] && <ReferenceLine x={t} stroke="#f59e0b" strokeWidth={2} />}
        </LineChart>
      </ResponsiveContainer>
      <div className="mt-1 text-[11px] text-slate-400">Click the chart to move the map's time cursor. µg/m³, hourly.</div>
    </div>
  );
}
