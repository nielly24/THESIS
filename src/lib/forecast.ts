import type { ForecastInputs, ForecastPoint, Node, TelemetryPoint } from "./types";

const HOUR_MS = 60 * 60_000;
const TREND_WINDOW_MS = 3 * HOUR_MS;

/** Neutral fallback used while live inputs are unavailable. */
export const DEFAULT_FORECAST_INPUTS: ForecastInputs = {
  rainMax6Pct: 0,
  noah: "NORMAL",
  pagasaSignal: 0,
  sources: { rain: false, noah: false, pagasa: false },
};

/**
 * Convert rain probability and regional advisories into a small, explicit
 * six-hour water-level adjustment. These are provisional heuristics, not
 * locally calibrated hydrology coefficients.
 */
export function environmentalRiseCm(inputs: ForecastInputs): number {
  const rainPct = Number.isFinite(inputs.rainMax6Pct)
    ? Math.min(100, Math.max(0, inputs.rainMax6Pct))
    : 0;
  const signal = Number.isFinite(inputs.pagasaSignal)
    ? Math.min(5, Math.max(0, inputs.pagasaSignal))
    : 0;
  const noahRise = inputs.noah === "CRITICAL" ? 16 : inputs.noah === "WARNING" ? 8 : 0;
  return Math.round((rainPct * 0.12 + noahRise + signal * 2) * 10) / 10;
}

/** Estimate the observed water-level rate from readings in the latest 3 hours. */
export function estimateWaterTrendCmPerHour(
  node: Node,
  telemetry: TelemetryPoint[],
): number {
  const samples = telemetry
    .map((point) => ({
      at: Date.parse(point.timestamp),
      level: Math.max(0, node.baseline_depth_cm - point.water_distance_cm),
    }))
    .filter((point) => Number.isFinite(point.at))
    .sort((a, b) => a.at - b.at);

  const latest = samples[samples.length - 1];
  if (!latest) return 0;
  const recent = samples.filter((point) => point.at >= latest.at - TREND_WINDOW_MS);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (!first || !last || first === last) return 0;

  const elapsedHours = (last.at - first.at) / HOUR_MS;
  if (elapsedHours <= 0) return 0;
  return (last.level - first.level) / elapsedHours;
}

/**
 * Deterministic six-hour estimate: recent sensor trend plus the forecast rain
 * probability and Cagayan advisory signals, applied progressively over time.
 */
export function generateForecast(
  node: Node,
  telemetry: TelemetryPoint[],
  inputs: ForecastInputs = DEFAULT_FORECAST_INPUTS,
  now = Date.now(),
): ForecastPoint[] {
  const ordered = telemetry
    .filter((point) => Number.isFinite(Date.parse(point.timestamp)))
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const latest = ordered[ordered.length - 1];
  if (!latest) return [];

  const currentLevel = Math.max(0, node.baseline_depth_cm - latest.water_distance_cm);
  const sensorTrend = estimateWaterTrendCmPerHour(node, ordered);
  const weatherAndAdvisoryRise = environmentalRiseCm(inputs);
  const maximumDepth = Math.max(0, node.baseline_depth_cm - 10);

  return Array.from({ length: 6 }, (_, index) => {
    const hoursAhead = index + 1;
    const projectedLevel = Math.min(
      maximumDepth,
      Math.max(0, currentLevel + sensorTrend * hoursAhead + weatherAndAdvisoryRise * (hoursAhead / 6)),
    );
    const createdAt = new Date(now).toISOString();
    return {
      node_id: node.node_id,
      predicted_water_distance_cm: Math.round((node.baseline_depth_cm - projectedLevel) * 10) / 10,
      target_forecast_timestamp: new Date(now + hoursAhead * HOUR_MS).toISOString(),
      created_at: createdAt,
    };
  });
}