export interface SensorInfo {
  sensorId: number;
  locationId: number;
  name: string;
  lat: number;
  lon: number;
  datetimeFirst: string | null;
  datetimeLast: string | null;
  distanceKm?: number;
  provider?: string;
  monitor?: boolean;
}

/** One hourly reading; t = start of the hour (epoch ms, UTC). */
export interface Reading {
  t: number;
  v: number;
}

export type AnomalyType = "spike" | "drop" | "flatline" | "gap" | "zero_or_negative";

export interface Anomaly {
  type: AnomalyType;
  start: number; // epoch ms
  end: number; // epoch ms (inclusive hour start)
  hours: number;
  stats: Record<string, number>;
}
