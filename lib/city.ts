export const CITIES = {
  delhi: { name: "Delhi, India", lat: 28.6139, lon: 77.209 },
  london: { name: "London, UK", lat: 51.5074, lon: -0.1278 },
  la: { name: "Los Angeles, USA", lat: 34.0522, lon: -118.2437 },
} as const;
export type CityKey = keyof typeof CITIES;
export const DEFAULT_CITY: CityKey = "la"; // finalised after the OpenAQ coverage check (scripts/survey.mjs)
