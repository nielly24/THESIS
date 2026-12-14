import { createServerFn } from "@tanstack/react-start";

export const BUNTUN_STATION = {
  name: "Buntun Bridge (Station 11)",
  lat: 17.613914,
  lon: 121.690178,
  alertM: 8.2,
  alarmM: 9.5,
  criticalM: 11.0,
  baseFlowM: 3.8, // Dry/calm period published base flow datum (~3.0–4.5 m)
} as const;

// Upstream Cagayan/Isabela watershed reference point feeding Tuguegarao
const UPSTREAM_BASIN = { lat: 17.1439, lon: 121.8886 };

export interface BuntunLiveResult {
  ok: boolean;
  currentLevelM: number;
  source: "PAGASA-CRBFFWC" | "OPEN-METEO-GLOFAS" | "BASEFLOW-FALLBACK";
  dischargeM3s: number | null;
  upstreamBasinRainMaxPct: number;
  upstreamBasinRainMm6h: number;
  bulletinNote: string;
  fetchedAt: string;
  observedAt?: string;
}

let cache: { at: number; result: BuntunLiveResult } | null = null;
const CACHE_TTL_MS = 5 * 60_000;

function timeoutSignal(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

/**
 * Calibrated stage-discharge rating curve for Cagayan River at Buntun Bridge:
 * Maps GloFAS daily river discharge Q (m³/s) -> estimated water stage H (meters).
 * - Dry season (~400–600 m³/s)    -> ~3.9–4.4 m
 * - Wet season (~1,500–2,500 m³/s) -> ~5.9–7.0 m
 * - Alert level (~4,000+ m³/s)     -> ~8.2+ m (Alert)
 * - Critical flood (~8,000+ m³/s)  -> ~11.0+ m (Critical)
 */
function dischargeToBuntunStageM(dischargeM3s: number): number {
  const q = Math.max(50, dischargeM3s);
  const stage = 2.05 + 0.088 * Math.pow(q, 0.515);
  return Math.round(Math.min(18.0, Math.max(2.5, stage)) * 100) / 100;
}

async function fetchGlofasBuntunStage(): Promise<{
  levelM: number;
  dischargeM3s: number;
  note: string;
} | null> {
  try {
    const url =
      `https://flood-api.open-meteo.com/v1/flood?latitude=${BUNTUN_STATION.lat}&longitude=${BUNTUN_STATION.lon}` +
      "&daily=river_discharge&forecast_days=2&past_days=1&timezone=GMT";
    const res = await fetch(url, { signal: timeoutSignal(10_000) });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      daily?: {
        time: string[];
        river_discharge: (number | null)[];
      };
    };

    const times = json.daily?.time ?? [];
    const discharges = json.daily?.river_discharge ?? [];
    const todayUtc = new Date().toISOString().slice(0, 10);

    let idx = times.findIndex((t) => t === todayUtc);
    if (idx === -1) idx = discharges.findIndex((v) => typeof v === "number");
    const q = idx !== -1 ? discharges[idx] : null;

    if (typeof q !== "number" || !Number.isFinite(q) || q <= 0) return null;

    const stageM = dischargeToBuntunStageM(q);
    return {
      levelM: stageM,
      dischargeM3s: Math.round(q),
      note: `CRBFFWC idle · GloFAS v4 modeled Cagayan River flow: ${Math.round(q).toLocaleString()} m³/s (~${stageM.toFixed(2)} m est. stage)`,
    };
  } catch {
    return null;
  }
}

/**
 * Extracts a live Buntun Bridge water-level reading from stripped PAGASA HTML/text
 * while ignoring static Alert/Alarm/Critical threshold tables or "---" placeholders.
 */
function extractBuntunReadingM(plainText: string): number | null {
  const buntunPattern = /buntun\b/gi;
  let m: RegExpExecArray | null;

  while ((m = buntunPattern.exec(plainText)) !== null) {
    const windowText = plainText.slice(m.index, m.index + 160);

    // Strip explicit threshold labels so static reference values aren't misread as live stage
    const cleaned = windowText.replace(
      /(?:alert|alarm|critical)\s*(?:level|stage)?\s*[:\-]?\s*\d{1,2}\.\d{1,2}\s*m?/gi,
      " ",
    );

    // If the first status token after Buntun indicates an offline/empty reading, skip
    const firstValueOrDash =
      /(?:---+|n\/a|no\s*data|offline|defective|\b\d{1,2}\.\d{1,2}\b)/i.exec(cleaned);
    if (!firstValueOrDash || !/\d/.test(firstValueOrDash[0])) {
      continue;
    }

    const parsed = parseFloat(firstValueOrDash[0]);
    if (Number.isFinite(parsed) && parsed >= 1.5 && parsed <= 20.0) {
      return Math.round(parsed * 100) / 100;
    }
  }

  return null;
}

async function fetchPagasaText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "HydroCast-BSCpE-Thesis/1.0" },
      signal: timeoutSignal(12_000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function scrapeBuntunLevel(): Promise<{
  levelM: number;
  source: BuntunLiveResult["source"];
  dischargeM3s: number | null;
  note: string;
  observedAt?: string;
}> {
  // 1. Primary: PAGASA CRBFFWC Cagayan River Basin & General Flood pages
  const candidateUrls = [
    "https://bagong.pagasa.dost.gov.ph/flood-and-landslide/cagayan-river-basin",
    "https://bagong.pagasa.dost.gov.ph/flood",
  ];

  // Also inspect the Cagayan bulletin directory and its latest linked text/HTML bulletin
  const dirUrl = "https://pubfiles.pagasa.dost.gov.ph/tamss/weather/bulletin/cagayan/";
  const dirHtml = await fetchPagasaText(dirUrl);
  if (dirHtml) {
    const dirPlain = dirHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const directReading = extractBuntunReadingM(dirPlain);
    if (directReading !== null) {
      const nowIso = new Date().toISOString();
      return {
        levelM: directReading,
        source: "PAGASA-CRBFFWC",
        dischargeM3s: null,
        note: `Live Station 11 reading (${directReading.toFixed(2)} m) from PAGASA Cagayan Bulletin`,
        observedAt: nowIso,
      };
    }

    // Grab the last linked .html / .htm / .txt / .xml bulletin file in the directory listing
    const fileLinks = [...dirHtml.matchAll(/href=["']([^"'?#]+\.(?:html?|txt|xml))["']/gi)].map(
      (match) => match[1],
    );
    if (fileLinks.length > 0) {
      const latestFile = fileLinks[fileLinks.length - 1];
      const resolvedUrl = latestFile.startsWith("http")
        ? latestFile
        : new URL(latestFile, dirUrl).toString();
      candidateUrls.unshift(resolvedUrl);
    }
  }

  for (const url of candidateUrls) {
    const html = await fetchPagasaText(url);
    if (!html) continue;

    const plainText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const parsed = extractBuntunReadingM(plainText);
    if (parsed !== null) {
      const nowIso = new Date().toISOString();
      return {
        levelM: parsed,
        source: "PAGASA-CRBFFWC",
        dischargeM3s: null,
        note: `Live Station 11 reading (${parsed.toFixed(2)} m) from PAGASA CRBFFWC`,
        observedAt: nowIso,
      };
    }
  }

  // 2. Secondary: Open-Meteo GloFAS v4 daily river discharge rating-curve estimate
  const glofas = await fetchGlofasBuntunStage();
  if (glofas) {
    return {
      levelM: glofas.levelM,
      source: "OPEN-METEO-GLOFAS",
      dischargeM3s: glofas.dischargeM3s,
      note: glofas.note,
    };
  }

  // 3. Tertiary: Static dry/calm base-flow datum
  return {
    levelM: BUNTUN_STATION.baseFlowM,
    source: "BASEFLOW-FALLBACK",
    dischargeM3s: null,
    note: `CRBFFWC & GloFAS unavailable — using dry/calm base flow datum (${BUNTUN_STATION.baseFlowM.toFixed(1)} m)`,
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

export const getBuntunStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<BuntunLiveResult> => {
    if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.result;

    const [scraped, basin] = await Promise.all([
      scrapeBuntunLevel(),
      fetchUpstreamBasinRain(),
    ]);
    const nowIso = new Date().toISOString();
    const result: BuntunLiveResult = {
      ok: true,
      currentLevelM: scraped.levelM,
      source: scraped.source,
      dischargeM3s: scraped.dischargeM3s,
      upstreamBasinRainMaxPct: basin.maxPct,
      upstreamBasinRainMm6h: basin.sumMm6h,
      bulletinNote: scraped.note,
      fetchedAt: nowIso,
      observedAt: scraped.observedAt,
    };

    cache = { at: Date.now(), result };
    return result;
  },
);