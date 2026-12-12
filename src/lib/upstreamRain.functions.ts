import { createServerFn } from "@tanstack/react-start";
import {
  predictFlood1to2Days,
  type FloodOutlook1to2Days,
  type UpstreamRainTotals,
} from "@/lib/buntunForecast";

const UPSTREAM_POINTS: Record<string, [number, number]> = {
  Santiago: [16.69, 121.55],
  Cauayan: [16.93, 121.77],
  Ilagan: [17.15, 121.89],
  Cabarroguis: [16.52, 121.52],
  Bayombong: [16.48, 121.15],
  Tuguegarao: [17.61, 121.72],
};

interface CachedOutlook {
  expiresAt: number;
  value: FloodOutlook1to2Days;
}

const CACHE_TTL_MS = 15 * 60_000;
let outlookCache: CachedOutlook | null = null;

function fallbackOutlook(): FloodOutlook1to2Days {
  return predictFlood1to2Days({
    r24: 0,
    r48: 0,
    r72: 0,
    r168: 0,
    fwd24: null,
  });
}

export const getUpstreamFloodOutlook = createServerFn({ method: "GET" }).handler(
  async (): Promise<FloodOutlook1to2Days> => {
    if (outlookCache && outlookCache.expiresAt > Date.now()) {
      return outlookCache.value;
    }

    try {
      const coords = Object.values(UPSTREAM_POINTS);
      const lats = coords.map(([lat]) => lat).join(",");
      const lons = coords.map(([, lon]) => lon).join(",");

      const params = new URLSearchParams({
        latitude: lats,
        longitude: lons,
        hourly: "precipitation",
        past_days: "7",
        forecast_days: "2",
        timezone: "Asia/Manila",
      });

      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?${params.toString()}`,
      );
      if (!res.ok) return outlookCache?.value ?? fallbackOutlook();

      const payload = (await res.json()) as
        | Array<{ hourly?: { time?: string[]; precipitation?: Array<number | null> } }>
        | { hourly?: { time?: string[]; precipitation?: Array<number | null> } };

      const locations = Array.isArray(payload) ? payload : [payload];
      const times = locations[0]?.hourly?.time ?? [];
      if (times.length === 0) return outlookCache?.value ?? fallbackOutlook();

      // Current Manila hour key ("YYYY-MM-DDTHH:00")
      const nowManilaIso = new Date(Date.now() + 8 * 3_600_000)
        .toISOString()
        .slice(0, 13) + ":00";

      let currentIdx = times.findIndex((t) => t >= nowManilaIso);
      if (currentIdx === -1) currentIdx = times.length - 1;

      // Basin-averaged precipitation at each hourly step across the 6 points
      const basinHourly: number[] = times.map((_, h) => {
        let sum = 0;
        let count = 0;
        for (const loc of locations) {
          const val = loc.hourly?.precipitation?.[h];
          if (typeof val === "number" && Number.isFinite(val)) {
            sum += val;
            count += 1;
          }
        }
        return count > 0 ? sum / count : 0;
      });

      const sumSlice = (start: number, endInclusive: number): number => {
        const s = Math.max(0, start);
        const e = Math.min(basinHourly.length - 1, endInclusive);
        let total = 0;
        for (let i = s; i <= e; i++) total += basinHourly[i] ?? 0;
        return Number(total.toFixed(1));
      };

      const has24hAhead = currentIdx + 24 < basinHourly.length;
      const totals: UpstreamRainTotals = {
        r24: sumSlice(currentIdx - 23, currentIdx),
        r48: sumSlice(currentIdx - 47, currentIdx),
        r72: sumSlice(currentIdx - 71, currentIdx),
        r168: sumSlice(currentIdx - 167, currentIdx),
        fwd24: has24hAhead ? sumSlice(currentIdx + 1, currentIdx + 24) : null,
      };

      const result = predictFlood1to2Days(totals);
      outlookCache = {
        expiresAt: Date.now() + CACHE_TTL_MS,
        value: result,
      };
      return result;
    } catch {
      return outlookCache?.value ?? fallbackOutlook();
    }
  },
);