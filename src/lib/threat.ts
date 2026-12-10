/**
 * HydroCast Threat Index — hybrid deterministic weighted risk algorithm
 * with non-compensatory ground-truth sensor safety overrides.
 *
 *   Open-Meteo rain probability   30%
 *   Project NOAH regional status  15%
 *   PAGASA typhoon signal         15%
 *   Local ESP32 water depth       40% (full score at 2.0 m)
 *
 * Ground-truth override floors:
 *   - Depth >= 0.50 m OR rise >= 1.0 cm/min (at >= 0.25 m depth) -> 100% (CRITICAL)
 *   - Depth >= 0.30 m OR rise >= 0.5 cm/min (at >= 0.15 m depth) -> 85%  (HIGH / Siren Armed)
 */

export const TUGUEGARAO = { lat: 17.6132, lon: 121.727, tz: "Asia/Manila" } as const;

export type NoahStatus = "NORMAL" | "WARNING" | "CRITICAL";

export interface RainReading {
  /** Max precipitation probability across the next 3 hours (0-100). */
  maxNext3: number;
  next3: { hour: string; probability: number }[];
  fetchedAt: string;
}

/** Open-Meteo — real live fetch (public API, no key required). */
export async function fetchOpenMeteoRain(): Promise<RainReading> {
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${TUGUEGARAO.lat}&longitude=${TUGUEGARAO.lon}` +
    "&hourly=precipitation_probability&timeformat=unixtime" +
    `&timezone=${encodeURIComponent(TUGUEGARAO.tz)}&forecast_days=2`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo returned ${res.status}`);
  const json = (await res.json()) as {
    hourly?: { time: number[]; precipitation_probability: (number | null)[] };
  };
  const times = json.hourly?.time ?? [];
  const probs = json.hourly?.precipitation_probability ?? [];

  const nowSec = Math.floor(Date.now() / 1000);
  let start = times.findIndex((t) => t > nowSec);
  if (start === -1) start = Math.max(0, times.length - 3);

  const next3 = [0, 1, 2].map((i) => {
    const t = times[start + i];
    const p = probs[start + i];
    return {
      hour: t
        ? new Date(t * 1000).toLocaleTimeString("en-PH", {
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
            timeZone: TUGUEGARAO.tz,
          })
        : "—",
      probability: typeof p === "number" ? p : 0,
    };
  });
  const maxNext3 = Math.max(0, ...next3.map((n) => n.probability));
  return { maxNext3, next3, fetchedAt: new Date().toISOString() };
}

/**
 * Project NOAH / PAGASA General Flood Advisory fallback.
 * Defaults to NORMAL (0 pts) when the external advisory feed is unreachable.
 */
export async function fetchNoahStatus(): Promise<NoahStatus> {
  return "NORMAL";
}

/**
 * PAGASA Tropical Cyclone Wind Signal fallback.
 * Defaults to 0 (No Signal, 0 pts) when the external bulletin feed is unreachable.
 */
export async function fetchPagasaSignal(): Promise<number> {
  return 0;
}

/* ------------------------------------------------------------------ */
/* Weighted Threat Index + Ground-Truth Safety Overrides               */
/* ------------------------------------------------------------------ */

export const NOAH_SCORE: Record<NoahStatus, number> = {
  NORMAL: 0,
  WARNING: 7.5,
  CRITICAL: 15,
};

export const FULL_SENSOR_DEPTH_M = 2.0;

/** Ground-truth sensor override thresholds. */
export const OVERRIDE_DANGER_DEPTH_M = 0.3; // 30 cm -> 85% (HIGH + Siren)
export const OVERRIDE_CRITICAL_DEPTH_M = 0.5; // 50 cm -> 100% (CRITICAL)
export const OVERRIDE_DANGER_RISE_CM_MIN = 0.5; // +0.5 cm/min at >= 15 cm -> 85%
export const OVERRIDE_CRITICAL_RISE_CM_MIN = 1.0; // +1.0 cm/min at >= 25 cm -> 100%

export const OVERRIDE_DANGER_FLOOR = 85;
export const OVERRIDE_CRITICAL_FLOOR = 100;

export function pagasaScore(signal: number): number {
  if (signal >= 3) return 15;
  if (signal === 2) return 10;
  if (signal === 1) return 5;
  return 0;
}

export function hardwareScore(depthM: number): number {
  return Math.min(Math.max(depthM, 0) / FULL_SENSOR_DEPTH_M, 1) * 40;
}

export interface ThreatInputs {
  rainMaxPct: number;
  noah: NoahStatus;
  pagasaSignal: number;
  depthM: number;
  /** Optional water-level rise rate in cm/min computed across consecutive sensor packets. */
  riseRateCmPerMin?: number;
}

export interface ThreatBreakdown {
  rain: number;
  noah: number;
  pagasa: number;
  hardware: number;
  weightedTotal: number;
  total: number;
  overrideReason: string | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function computeThreatIndex(input: ThreatInputs): ThreatBreakdown {
  const rain = r1((Math.min(100, Math.max(0, input.rainMaxPct)) / 100) * 30);
  const noah = NOAH_SCORE[input.noah];
  const pagasa = pagasaScore(input.pagasaSignal);
  const hardware = r1(hardwareScore(input.depthM));
  const weightedTotal = Math.round(Math.min(100, Math.max(0, rain + noah + pagasa + hardware)));

  const depthM = Math.max(0, input.depthM);
  const depthCm = Math.round(depthM * 100);
  const riseRate =
    typeof input.riseRateCmPerMin === "number" && Number.isFinite(input.riseRateCmPerMin)
      ? Math.max(0, input.riseRateCmPerMin)
      : 0;

  let overrideFloor = 0;
  let candidateReason: string | null = null;

  if (depthM >= OVERRIDE_CRITICAL_DEPTH_M) {
    overrideFloor = OVERRIDE_CRITICAL_FLOOR;
    candidateReason = `Street depth ${depthCm} cm (Critical limit ≥ ${Math.round(OVERRIDE_CRITICAL_DEPTH_M * 100)} cm)`;
  } else if (depthM >= 0.25 && riseRate >= OVERRIDE_CRITICAL_RISE_CM_MIN) {
    overrideFloor = OVERRIDE_CRITICAL_FLOOR;
    candidateReason = `Rapid surge +${riseRate.toFixed(1)} cm/min at ${depthCm} cm depth`;
  } else if (depthM >= OVERRIDE_DANGER_DEPTH_M) {
    overrideFloor = OVERRIDE_DANGER_FLOOR;
    candidateReason = `Street depth ${depthCm} cm (Danger limit ≥ ${Math.round(OVERRIDE_DANGER_DEPTH_M * 100)} cm)`;
  } else if (depthM >= 0.15 && riseRate >= OVERRIDE_DANGER_RISE_CM_MIN) {
    overrideFloor = OVERRIDE_DANGER_FLOOR;
    candidateReason = `Fast rise +${riseRate.toFixed(1)} cm/min at ${depthCm} cm depth`;
  }

  const isOverridden = overrideFloor > weightedTotal;
  const total = isOverridden ? overrideFloor : weightedTotal;

  return {
    rain,
    noah,
    pagasa,
    hardware,
    weightedTotal,
    total,
    overrideReason: isOverridden ? candidateReason : null,
  };
}

export interface ThreatBand {
  label: string;
  color: string;
  flash: boolean;
}

export function threatBand(total: number): ThreatBand {
  if (total >= 100) return { label: "CRITICAL", color: "var(--color-risk-critical)", flash: true };
  if (total > 70) return { label: "HIGH", color: "var(--color-risk-danger)", flash: false };
  if (total > 30) return { label: "ELEVATED", color: "var(--color-risk-watch)", flash: false };
  return { label: "LOW", color: "var(--color-risk-safe)", flash: false };
}

export const SIREN_THRESHOLD = 85;

/* ------------------------------------------------------------------ */
/* PAGASA live bulletin — signal extraction                            */
/* ------------------------------------------------------------------ */

export interface PagasaAreaObject {
  name: string;
  part: boolean;
  includes?: { type?: string; term?: string; part?: string; objects?: string[] };
  islands?: unknown[];
}

export interface PagasaSignalAreas {
  areas: Record<string, PagasaAreaObject[]>;
}

export type PagasaSignals = Record<"1" | "2" | "3" | "4" | "5", PagasaSignalAreas | null>;

export function cagayanSignal(signals: PagasaSignals): number {
  const levels = ["5", "4", "3", "2", "1"] as const;
  for (const level of levels) {
    const group = signals[level];
    if (!group?.areas) continue;
    for (const list of Object.values(group.areas)) {
      for (const area of list ?? []) {
        if (!/cagayan|tuguegarao/i.test(area.name)) continue;
        if (!area.part) return Number(level);
        const objects = area.includes?.objects;
        if (objects?.some((o) => /tuguegarao/i.test(o))) return Number(level);
      }
    }
  }
  return 0;
}

export const BULLETIN_FRESH_MS = 48 * 60 * 60 * 1000;

export function isBulletinFresh(issuedIso: string, now = Date.now()): boolean {
  const issued = Date.parse(issuedIso);
  if (Number.isNaN(issued)) return false;
  return now - issued < BULLETIN_FRESH_MS;
}

/* ------------------------------------------------------------------ */
/* NOAH replacement — PAGASA General Flood Advisory classification     */
/* ------------------------------------------------------------------ */

const CRITICAL_RE =
  /\b(critical|inundat\w*|flood(ing|ed|s)|overflow(ing)?|spill(ing)?|evacuat\w*|high\s+risk|imminent|landslide)\b/i;
const WARNING_RE =
  /\b(rising|moderate|monitor\w*|prepar\w*|watch|swell\w*|heavy\s+rain\w*)\b/i;

export const NOAH_AREA_RE = /\bcagayan\b|\bregion\s*(?:ii|2)\b/i;

export function noahStatusFromText(text: string): NoahStatus {
  if (CRITICAL_RE.test(text)) return "CRITICAL";
  if (WARNING_RE.test(text)) return "WARNING";
  return "NORMAL";
}

const SUBTYPE_FINAL_RE = /final/i;
const SUBTYPE_SEVERE_RE = /severe|extreme/i;
const SUBTYPE_MODERATE_RE = /moderate/i;

const NOAH_RANK: Record<NoahStatus, number> = { NORMAL: 0, WARNING: 1, CRITICAL: 2 };

export function noahStatusFromAdvisory(subtype: string, message: string): NoahStatus {
  let base: NoahStatus = "NORMAL";
  if (SUBTYPE_FINAL_RE.test(subtype)) base = "NORMAL";
  else if (SUBTYPE_SEVERE_RE.test(subtype)) base = "CRITICAL";
  else if (SUBTYPE_MODERATE_RE.test(subtype)) base = "WARNING";
  const fromText = noahStatusFromText(message);
  return NOAH_RANK[fromText] > NOAH_RANK[base] ? fromText : base;
}

export interface NoahAdvisoryInput {
  subtype: string | null;
  headline: string | null;
  message: string | null;
}

export function noahStatusForRegion(advisories: NoahAdvisoryInput[]): {
  status: NoahStatus;
  matched: NoahAdvisoryInput[];
} {
  let status: NoahStatus = "NORMAL";
  const matched: NoahAdvisoryInput[] = [];
  for (const a of advisories) {
    const text = `${a.message ?? ""} ${a.headline ?? ""}`;
    if (!NOAH_AREA_RE.test(text)) continue;
    matched.push(a);
    const s = noahStatusFromAdvisory(a.subtype ?? "", text);
    if (NOAH_RANK[s] > NOAH_RANK[status]) status = s;
  }
  return { status, matched };
}