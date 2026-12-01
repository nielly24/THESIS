/**
 * HydroCast Threat Index — deterministic weighted risk algorithm (no ML).
 *
 *   Open-Meteo rain probability   30%
 *   Project NOAH regional status  15%
 *   PAGASA typhoon signal         15%
 *   Local ESP32 water depth       40% (full score at 2.0 m)
 */

export const TUGUEGARAO = { lat: 17.6132, lon: 121.727, tz: "Asia/Manila" } as const;

export type NoahStatus = "NORMAL" | "WARNING" | "CRITICAL";

export interface RainReading {
  /** Max precipitation probability across the next 3 hours (0-100). */
  maxNext3: number;
  next3: { hour: string; probability: number }[];
  fetchedAt: string;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

/** Stable 10-minute bucket so mock feeds don't flip on every render. */
function timeBucket(): number {
  return Math.floor(Date.now() / (10 * 60_000));
}

/**
 * Project NOAH — regional flood warnings.
 * The official DOST-ASTI endpoint is not public yet; the request structure is
 * ready below and resolves a deterministic mock until it is provisioned:
 *
 *   const res = await fetch("https://noah-api.example.gov.ph/flood-warnings?region=car");
 */
const NOAH_CYCLE: NoahStatus[] = ["NORMAL", "NORMAL", "WARNING", "NORMAL", "WARNING", "CRITICAL"];
export async function fetchNoahStatus(): Promise<NoahStatus> {
  await delay(300);
  return NOAH_CYCLE[timeBucket() % NOAH_CYCLE.length];
}

/**
 * PAGASA Open Data — latest typhoon bulletin (e.g. via the bagyo-api parser).
 * Mocked the same way until access to the bulletin feed is granted:
 *
 *   const res = await fetch("https://bagyo-api.example.com/latest");
 */
const SIGNAL_CYCLE = [0, 0, 1, 0, 2, 1] as const;
export async function fetchPagasaSignal(): Promise<number> {
  await delay(300);
  return SIGNAL_CYCLE[timeBucket() % SIGNAL_CYCLE.length];
}

/* ------------------------------------------------------------------ */
/* Weighted Threat Index                                               */
/* ------------------------------------------------------------------ */

export const NOAH_SCORE: Record<NoahStatus, number> = {
  NORMAL: 0,
  WARNING: 7.5,
  CRITICAL: 15,
};

export const FULL_SENSOR_DEPTH_M = 2.0;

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
}

export interface ThreatBreakdown {
  rain: number;
  noah: number;
  pagasa: number;
  hardware: number;
  total: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function computeThreatIndex(input: ThreatInputs): ThreatBreakdown {
  const rain = r1((Math.min(100, Math.max(0, input.rainMaxPct)) / 100) * 30);
  const noah = NOAH_SCORE[input.noah];
  const pagasa = pagasaScore(input.pagasaSignal);
  const hardware = r1(hardwareScore(input.depthM));
  const total = Math.round(Math.min(100, Math.max(0, rain + noah + pagasa + hardware)));
  return { rain, noah, pagasa, hardware, total };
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

/**
 * Highest TCWS level whose bulletin areas cover Tuguegarao City. PAGASA
 * bulletins either name the whole province ("Cagayan", part=false), a
 * specific portion (town list — Tuguegarao is only covered when named),
 * or "the rest of Cagayan" (covers the province except what higher
 * bulletins already listed — Tuguegarao is only covered when named there).
 */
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

/** Bulletins are issued every 3–12 h during an event; older than this means over. */
export const BULLETIN_FRESH_MS = 48 * 60 * 60 * 1000;

export function isBulletinFresh(issuedIso: string, now = Date.now()): boolean {
  const issued = Date.parse(issuedIso);
  if (Number.isNaN(issued)) return false;
  return now - issued < BULLETIN_FRESH_MS;
}

/* ------------------------------------------------------------------ */
/* NOAH replacement — PAGASA General Flood Advisory classification     */
/* ------------------------------------------------------------------ */

/**
 * Advisory body copy is scanned for the same keyword tiers as the Python
 * scraper (noah_scraper.py): active flooding / critical water levels →
 * CRITICAL; rising levels / preparation / monitoring → WARNING; else NORMAL.
 */
const CRITICAL_RE =
  /\b(critical|inundat\w*|flood(ing|ed|s)|overflow(ing)?|spill(ing)?|evacuat\w*|high\s+risk|imminent|landslide)\b/i;
const WARNING_RE =
  /\b(rising|moderate|monitor\w*|prepar\w*|watch|swell\w*|heavy\s+rain\w*)\b/i;

/** Tuguegarao City sits in Cagayan — Cagayan Valley, Region II. */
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

/**
 * Combine the "General Flood Advisory (…)" subtype with the body text.
 * The subtype sets a floor (Severe/Extreme → CRITICAL, Moderate → WARNING,
 * Final → NORMAL); body keywords can raise the severity but never lower it.
 */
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

/** Highest severity across every flood advisory touching Cagayan / Region II. */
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
