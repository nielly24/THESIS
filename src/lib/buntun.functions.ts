import { createServerFn } from "@tanstack/react-start";

export const BUNTUN_STATION = {
  name: "Buntun Bridge (Station 11)",
  lat: 17.613914,
  lon: 121.690178,
  alertM: 11.0,
  alarmM: 12.0,
  criticalM: 13.0,
  baseFlowM: 3.8, // Dry/calm period published base flow datum (~3.0–4.5 m)
} as const;

// Upstream Cagayan/Isabela watershed reference point feeding Tuguegarao
const UPSTREAM_BASIN = { lat: 17.1439, lon: 121.8886 };

export interface BuntunLiveResult {
  ok: boolean;
  currentLevelM: number;
  source: "PAGASA-CRBFFWC" | "BASEFLOW-FALLBACK";
  upstreamBasinRainMaxPct: number;
  upstreamBasinRainMm6h: number;
  bulletinNote: string;
  fetchedAt: string;
}

let cache: { at: number; result: BuntunLiveResult } | null = null;
const CACHE_TTL_MS = 5 * 60_000;

function timeoutSignal(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

async function scrapeBuntunLevel(): Promise<{ levelM: number; live: boolean; note: string }> {
  // PAGASA CRBFFWC Cagayan River Basin bulletin & water level pages
  const urls = [
    "https://bagong.pagasa.dost.gov.ph/flood-and-landslide/cagayan-river-basin",
    "https://pubfiles.pagasa.dost.gov.ph/tamss/weather/bulletin/cagayan/",
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "HydroCast-BSCpE-Thesis/1.0" },
        signal: timeoutSignal(12_000),
      });
      if (!res.ok) continue;
      const text = (await res.text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

      // Match Buntun station reading e.g. "Buntun ... 11.45 m" or "Buntun Bridge: 8.20"
      const match = /buntun[^0-9]{0,60}?(\d{1,2}\.\d{1,2})\s*m?\b/i.exec(text);
      if (match) {
        const parsed = parseFloat(match[1]);
        if (parsed >= 1.5 && parsed <= 20.0) {
          return {
            levelM: parsed,
            live: true,
            note: `Live Station 11 reading (${parsed.toFixed(2)} m) from PAGASA CRBFFWC`,
          };
        }
      }
    } catch {
      // Try next endpoint or fall back cleanly
    }
  }

  return {
    levelM: BUNTUN_STATION.baseFlowM,
    live: false,
    note: `CRBFFWC bulletin idle — using dry/calm base flow datum (${BUNTUN_STATION.baseFlowM.toFixed(1)} m)`,
  };
}

async function fetchUpstreamBasinRain(): Promise<{ maxPct: number; sumMm6h: number }> {
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${UPSTREAM_BASIN.lat}&longitude=${UPSTREAM_BASIN.lon}` +
      "&hourly=precipitation_probability,precipitation&timeformat=unixtime&timezone=Asia%2FManila&forecast_days=2";
    const res = await fetch(url, { signal: timeoutSignal(10_000) });
    if (!res.ok) return { maxPct: 0, sumMm6h: 0 };
    const json = (await res.json()) as {
      hourly?: {
        time: number[];
        precipitation_probability: (number | null)[];
        precipitation: (number | null)[];
      };
    };
    const times = json.hourly?.time ?? [];
    const probs = json.hourly?.precipitation_probability ?? [];
    const mm = json.hourly?.precipitation ?? [];
    const nowSec = Math.floor(Date.now() / 1000);
    let idx = times.findIndex((t) => t > nowSec);
    if (idx === -1) idx = Math.max(0, times.length - 6);

    let maxPct = 0;
    let sumMm6h = 0;
    for (let i = 0; i < 6; i++) {
      const p = probs[idx + i];
      const r = mm[idx + i];
      if (typeof p === "number" && p > maxPct) maxPct = p;
      if (typeof r === "number") sumMm6h += r;
    }
    return { maxPct, sumMm6h: Math.round(sumMm6h * 10) / 10 };
  } catch {
    return { maxPct: 0, sumMm6h: 0 };
  }
}

export const getBuntunStatus = createServerFn({ method: "GET" }).handler(async (): Promise<BuntunLiveResult> => {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.result;

  const [scraped, basin] = await Promise.all([scrapeBuntunLevel(), fetchUpstreamBasinRain()]);
  const result: BuntunLiveResult = {
    ok: true,
    currentLevelM: scraped.levelM,
    source: scraped.live ? "PAGASA-CRBFFWC" : "BASEFLOW-FALLBACK",
    upstreamBasinRainMaxPct: basin.maxPct,
    upstreamBasinRainMm6h: basin.sumMm6h,
    bulletinNote: scraped.note,
    fetchedAt: new Date().toISOString(),
  };

  cache = { at: Date.now(), result };
  return result;
});