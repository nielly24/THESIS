import pastOnlyRaw from "@/lib/flood_model_past_only.json";
import withFwd24Raw from "@/lib/flood_model_with_fwd24.json";

export interface TrainedFloodModelJson {
  feature_set: string;
  features: string[];
  transform: string;
  issue_hour_local: number;
  flood_stage_m: number;
  positive_means: string;
  mu: number[];
  sd: number[];
  weights: number[];
  bias: number;
  threshold: number;
  warning?: string;
}

const pastOnlyModel = (pastOnlyRaw ?? {}) as Partial<TrainedFloodModelJson>;
const withFwd24Model = (withFwd24Raw ?? {}) as Partial<TrainedFloodModelJson>;

export interface TimedStageReading {
  stageM: number;
  recordedAtMs: number;
}

export interface ShortTermProjection6h {
  available: boolean;
  reason?: string;
  currentStageM: number | null;
  latestAgeHours: number | null;
  sampleCount: number;
  riseRateMPerHr: number;
  rateAccelerating: boolean;
  lowM: number | null;
  midM: number | null;
  highM: number | null;
  label: string;
}

const MAX_READING_AGE_HOURS = 3.0;
const MIN_SPAN_HOURS = 0.25; // At least 15 mins between readings to avoid noise spikes
const MAX_LOOKBACK_HOURS = 12.0;
const CLOCK_SKEW_TOLERANCE_MS = 60_000;

/**
 * Short-term 6-hour straight-line stage projection from recent Buntun readings.
 * Never extrapolates from stale readings (> 3h old) or single data points.
 */
export function projectBuntun6h(
  readings: TimedStageReading[],
  nowMs: number = Date.now(),
): ShortTermProjection6h {
  const recent = (Array.isArray(readings) ? readings : [])
    .filter(
      (r) =>
        typeof r?.stageM === "number" &&
        Number.isFinite(r.stageM) &&
        typeof r?.recordedAtMs === "number" &&
        Number.isFinite(r.recordedAtMs) &&
        r.recordedAtMs <= nowMs + CLOCK_SKEW_TOLERANCE_MS &&
        (nowMs - r.recordedAtMs) / 3_600_000 <= MAX_LOOKBACK_HOURS,
    )
    .sort((a, b) => a.recordedAtMs - b.recordedAtMs);

  // Deduplicate readings taken within 5 minutes of each other
  const deduped: TimedStageReading[] = [];
  for (const r of recent) {
    const last = deduped[deduped.length - 1];
    if (!last || r.recordedAtMs - last.recordedAtMs >= 5 * 60_000) {
      deduped.push(r);
    } else {
      deduped[deduped.length - 1] = r;
    }
  }

  const latest = deduped[deduped.length - 1] ?? null;
  const latestAgeHours = latest
    ? Number((Math.max(0, nowMs - latest.recordedAtMs) / 3_600_000).toFixed(2))
    : null;

  if (!latest || latestAgeHours === null || latestAgeHours > MAX_READING_AGE_HOURS) {
    return {
      available: false,
      reason: "Not enough recent readings (latest Buntun update is > 3 hours old)",
      currentStageM: latest ? Number(latest.stageM.toFixed(2)) : null,
      latestAgeHours,
      sampleCount: deduped.length,
      riseRateMPerHr: 0,
      rateAccelerating: false,
      lowM: null,
      midM: null,
      highM: null,
      label: "Projected from recent readings",
    };
  }

  const earliest = deduped[0];
  const spanHours = (latest.recordedAtMs - earliest.recordedAtMs) / 3_600_000;

  if (deduped.length < 2 || spanHours < MIN_SPAN_HOURS) {
    return {
      available: false,
      reason: "Not enough recent readings (need at least 2 readings 15+ mins apart)",
      currentStageM: Number(latest.stageM.toFixed(2)),
      latestAgeHours,
      sampleCount: deduped.length,
      riseRateMPerHr: 0,
      rateAccelerating: false,
      lowM: null,
      midM: null,
      highM: null,
      label: "Projected from recent readings",
    };
  }

  // Overall slope across the recent window (m/hr)
  const overallRate = (latest.stageM - earliest.stageM) / spanHours;

  // Check if rate is accelerating/decelerating across the last two intervals
  let rateAccelerating = false;
  let rateDelta = 0;
  if (deduped.length >= 3) {
    const prev = deduped[deduped.length - 2];
    const prevPrev = deduped[deduped.length - 3];
    const dtLast = Math.max(0.1, (latest.recordedAtMs - prev.recordedAtMs) / 3_600_000);
    const dtPrev = Math.max(0.1, (prev.recordedAtMs - prevPrev.recordedAtMs) / 3_600_000);
    const rateLast = (latest.stageM - prev.stageM) / dtLast;
    const ratePrev = (prev.stageM - prevPrev.stageM) / dtPrev;
    rateDelta = Math.abs(rateLast - ratePrev);
    rateAccelerating = rateDelta >= 0.08;
  }

  // Measure straight-line fit residual across intermediate points to widen uncertainty
  let maxDeviationM = 0;
  for (const pt of deduped) {
    const dt = (pt.recordedAtMs - earliest.recordedAtMs) / 3_600_000;
    const lineStage = earliest.stageM + overallRate * dt;
    maxDeviationM = Math.max(maxDeviationM, Math.abs(pt.stageM - lineStage));
  }

  const midM = Number((latest.stageM + overallRate * 6).toFixed(2));
  const halfBandM = Number(
    Math.min(1.6, Math.max(0.25, 0.25 + maxDeviationM * 2 + rateDelta * 3)).toFixed(2),
  );

  return {
    available: true,
    currentStageM: Number(latest.stageM.toFixed(2)),
    latestAgeHours,
    sampleCount: deduped.length,
    riseRateMPerHr: Number(overallRate.toFixed(2)),
    rateAccelerating,
    lowM: Number(Math.max(1.0, midM - halfBandM).toFixed(2)),
    midM,
    highM: Number((midM + halfBandM).toFixed(2)),
    label: "Projected from recent readings",
  };
}

export interface UpstreamRainTotals {
  r24: number;
  r48: number;
  r72: number;
  r168: number;
  fwd24: number | null;
}

export type OutlookTier = "low" | "watch" | "warning";

export interface FloodOutlook1to2Days {
  probability: number;
  percent: number;
  tier: OutlookTier;
  tierLabel: string;
  featureSetUsed: "with_fwd24" | "past_only";
  floodStageThresholdM: number;
  rainTotalsMm: UpstreamRainTotals;
  disclaimer: string;
}

function finiteOrZero(val: unknown): number {
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

function runLogisticModel(
  model: Partial<TrainedFloodModelJson>,
  rawMap: Record<string, number>,
): number {
  const features = Array.isArray(model.features) ? model.features : [];
  if (features.length === 0) return 0;

  let z = finiteOrZero(model.bias);
  for (let i = 0; i < features.length; i++) {
    const feat = features[i];
    const x = Math.max(0, finiteOrZero(rawMap[feat]));
    const transformed = Math.log1p(x);
    const mu = finiteOrZero(model.mu?.[i]);
    const sdRaw = model.sd?.[i];
    const sd = typeof sdRaw === "number" && Number.isFinite(sdRaw) && sdRaw !== 0 ? sdRaw : 1;
    const w = finiteOrZero(model.weights?.[i]);
    z += w * ((transformed - mu) / sd);
  }

  const clamped = Math.max(-30, Math.min(30, z));
  const prob = 1 / (1 + Math.exp(-clamped));
  return Number.isFinite(prob) ? prob : 0;
}

/**
 * Predicts whether Buntun Bridge will reach >= 10.0 m within the next 1-2 days
 * using the trained logistic regression coefficients from train_flood_model.py.
 */
export function predictFlood1to2Days(
  rain: UpstreamRainTotals,
): FloodOutlook1to2Days {
  const hasForecast =
    typeof rain?.fwd24 === "number" && Number.isFinite(rain.fwd24);
  const model = hasForecast ? withFwd24Model : pastOnlyModel;
  const featureSetUsed = hasForecast ? "with_fwd24" : "past_only";

  const sanitizedRain: UpstreamRainTotals = {
    r24: Math.max(0, finiteOrZero(rain?.r24)),
    r48: Math.max(0, finiteOrZero(rain?.r48)),
    r72: Math.max(0, finiteOrZero(rain?.r72)),
    r168: Math.max(0, finiteOrZero(rain?.r168)),
    fwd24: hasForecast ? Math.max(0, finiteOrZero(rain.fwd24)) : null,
  };

  const p = runLogisticModel(model, {
    r24: sanitizedRain.r24,
    r48: sanitizedRain.r48,
    r72: sanitizedRain.r72,
    r168: sanitizedRain.r168,
    fwd24: sanitizedRain.fwd24 ?? 0,
  });

  const percent = Math.round(p * 100);
  // Two-tier thresholding: >= 0.80 Warning, >= 0.50 Watch, < 0.50 Low
  const tier: OutlookTier = p >= 0.8 ? "warning" : p >= 0.5 ? "watch" : "low";
  const tierLabel =
    tier === "warning"
      ? "Warning (High 1–2d flood likelihood)"
      : tier === "watch"
        ? "Watch (Elevated 1–2d rain buildup)"
        : "Low (1–2d river flood unlikely)";

  const thresholdM =
    typeof model.flood_stage_m === "number" && Number.isFinite(model.flood_stage_m)
      ? model.flood_stage_m
      : 10.0;

  return {
    probability: Number(p.toFixed(3)),
    percent,
    tier,
    tierLabel,
    featureSetUsed,
    floodStageThresholdM: thresholdM,
    rainTotalsMm: sanitizedRain,
    disclaimer: hasForecast
      ? "Uses past 7d basin rain + Open-Meteo 24h forecast (proof-of-concept model)."
      : "Uses past 7d observed upstream basin rain only (proof-of-concept model).",
  };
}