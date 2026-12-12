import {
  projectBuntun6h,
  type FloodOutlook1to2Days,
  type ShortTermProjection6h,
  type TimedStageReading,
} from "@/lib/buntunForecast";
import type { NoahStatus } from "@/lib/threat";

export type ObservationSource =
  | "resident"
  | "bdrrmc"
  | "flood_mark"
  | "cdrrmo_record"
  | "own_sensor";

export type FloodType = "river_overflow" | "local_ponding";
export type ObservationConfidence = "high" | "medium" | "low";
export type ObservationStatus = "active" | "pending" | "superseded";

export interface FloodObservation {
  id: string;
  node_id: string;
  buntun_stage_m: number;
  observed_date: string;
  event_name: string;
  source: ObservationSource;
  flood_type: FloodType;
  depth_cm: number | null;
  confidence: ObservationConfidence;
  status: ObservationStatus;
  notes: string | null;
  entered_by: string;
  entered_at: string;
  superseded_at?: string | null;
  superseded_by?: string | null;
  supersede_reason?: string | null;
}

export interface NodeTriggerSummary {
  nodeId: string;
  triggerStageM: number | null;
  minObservedM: number | null;
  maxObservedM: number | null;
  spreadM: number;
  hasDisagreement: boolean;
  observationCount: number;
  highConfidenceCount: number;
  pendingCount: number;
  confidence: "high" | "medium" | "low" | "unanchored";
  primarySourceLabel: string;
  lastUpdatedAt: string | null;
}

export interface StageProjection6h {
  lowM: number;
  midM: number;
  highM: number;
}

export interface StageMarginEvaluation {
  nodeId: string;
  trigger: NodeTriggerSummary;
  buntunCurrentM: number;
  buntunRiseRateMPerHr: number;
  marginM: number | null;
  projection6h: ShortTermProjection6h;
  projectedStage6h: StageProjection6h;
  projectedMargin6hM: number | null;
  hoursToTrigger: number | null;
  approxInundationDepthM: number;
  outlook1to2d: FloodOutlook1to2Days | null;
  streetRiskLevel: "NORMAL" | "WARNING" | "CRITICAL";
}

const SOURCE_LABELS: Record<ObservationSource, string> = {
  resident: "Resident report",
  bdrrmc: "BDRRMC",
  flood_mark: "Flood mark",
  cdrrmo_record: "CDRRMO record",
  own_sensor: "HydroCast sensor",
};

/**
 * Derives a node's river trigger stage from active river_overflow observations.
 * - Excludes local_ponding so rain puddles don't lower the river trigger.
 * - Uses the lowest high-confidence stage (or medium-confidence if none are high)
 *   so single low-confidence outliers cannot trigger false alarms.
 */
export function computeNodeTrigger(
  nodeId: string,
  allObservations: FloodObservation[],
): NodeTriggerSummary {
  const nodeObs = allObservations.filter((o) => o.node_id === nodeId);
  const pendingCount = nodeObs.filter((o) => o.status === "pending").length;

  const activeRiverObs = nodeObs
    .filter((o) => o.status === "active" && o.flood_type === "river_overflow")
    .sort((a, b) => Number(a.buntun_stage_m) - Number(b.buntun_stage_m));

  if (activeRiverObs.length === 0) {
    return {
      nodeId,
      triggerStageM: null,
      minObservedM: null,
      maxObservedM: null,
      spreadM: 0,
      hasDisagreement: false,
      observationCount: 0,
      highConfidenceCount: 0,
      pendingCount,
      confidence: "unanchored",
      primarySourceLabel: "No river flood history recorded yet",
      lastUpdatedAt: null,
    };
  }

  const stages = activeRiverObs.map((o) => Number(o.buntun_stage_m));
  const minObservedM = Number(Math.min(...stages).toFixed(2));
  const maxObservedM = Number(Math.max(...stages).toFixed(2));
  const spreadM = Number((maxObservedM - minObservedM).toFixed(2));
  const hasDisagreement = spreadM >= 0.8;

  const highObs = activeRiverObs.filter((o) => o.confidence === "high");
  const medObs = activeRiverObs.filter((o) => o.confidence === "medium");

  const governingPool =
    highObs.length > 0 ? highObs : medObs.length > 0 ? medObs : activeRiverObs;
  const governing = governingPool[0];
  const triggerStageM = Number(Number(governing.buntun_stage_m).toFixed(2));

  const confidence: NodeTriggerSummary["confidence"] =
    highObs.length > 0 ? "high" : medObs.length > 0 ? "medium" : "low";

  const extraCount = activeRiverObs.length - 1;
  const sourceName = SOURCE_LABELS[governing.source] ?? governing.source;
  const primarySourceLabel =
    extraCount > 0
      ? `${governing.event_name} · ${sourceName} (+${extraCount} more)`
      : `${governing.event_name} · ${sourceName}`;

  const latestTs =
    [...activeRiverObs].sort(
      (a, b) => Date.parse(b.entered_at) - Date.parse(a.entered_at),
    )[0]?.entered_at ?? null;

  return {
    nodeId,
    triggerStageM,
    minObservedM,
    maxObservedM,
    spreadM,
    hasDisagreement,
    observationCount: activeRiverObs.length,
    highConfidenceCount: highObs.length,
    pendingCount,
    confidence,
    primarySourceLabel,
    lastUpdatedAt: latestTs,
  };
}

/**
 * Evaluates Buntun River stage margin against a node's historical trigger.
 * - Horizon 1 (Now): physical street depth sensor + current Buntun margin.
 * - Horizon 2 (Next 6h): straight-line rate projection from fresh Buntun readings (< 3h old).
 * - Horizon 3 (Next 1-2d): trained upstream-rain logistic regression outlook.
 */
export function evaluateNodeStageMargin(params: {
  nodeId: string;
  trigger: NodeTriggerSummary;
  buntunCurrentM: number;
  buntunRiseRateMPerHr?: number;
  recentBuntunReadings?: TimedStageReading[];
  outlook1to2d?: FloodOutlook1to2Days | null;
  upstreamBasinRainMm6h?: number;
  localRainMax3Pct?: number;
  noahStatus?: NoahStatus;
  pagasaSignal?: number;
  localSensorDepthM?: number;
}): StageMarginEvaluation {
  const {
    nodeId,
    trigger,
    buntunCurrentM,
    buntunRiseRateMPerHr,
    recentBuntunReadings = [],
    outlook1to2d = null,
    localSensorDepthM = 0,
  } = params;

  const safeCurrentM = Number.isFinite(buntunCurrentM) ? buntunCurrentM : 3.8;
  const projection6h = projectBuntun6h(recentBuntunReadings);
  const effectiveRiseRate = projection6h.available
    ? projection6h.riseRateMPerHr
    : (buntunRiseRateMPerHr ?? 0);

  const projectedStage6h: StageProjection6h =
    projection6h.available &&
    typeof projection6h.lowM === "number" &&
    typeof projection6h.midM === "number" &&
    typeof projection6h.highM === "number"
      ? {
          lowM: projection6h.lowM,
          midM: projection6h.midM,
          highM: projection6h.highM,
        }
      : {
          lowM: Number(safeCurrentM.toFixed(2)),
          midM: Number(safeCurrentM.toFixed(2)),
          highM: Number(safeCurrentM.toFixed(2)),
        };

  const triggerStageM = trigger.triggerStageM;
  const marginM =
    triggerStageM !== null
      ? Number((triggerStageM - safeCurrentM).toFixed(2))
      : null;

  const projectedMargin6hM =
    triggerStageM !== null && projection6h.available && projection6h.midM !== null
      ? Number((triggerStageM - projection6h.midM).toFixed(2))
      : null;

  const hoursToTrigger =
    marginM === null
      ? null
      : marginM <= 0
        ? 0
        : projection6h.available && projection6h.riseRateMPerHr >= 0.03
          ? Number((marginM / projection6h.riseRateMPerHr).toFixed(1))
          : null;

  const approxInundationDepthM =
    projectedMargin6hM !== null && projectedMargin6hM < 0
      ? Number(Math.abs(projectedMargin6hM).toFixed(2))
      : 0;

  let streetRiskLevel: StageMarginEvaluation["streetRiskLevel"] = "NORMAL";
  if (localSensorDepthM >= 0.3 || (marginM !== null && marginM <= 0)) {
    streetRiskLevel = "CRITICAL";
  } else if (
    localSensorDepthM >= 0.15 ||
    (projectedMargin6hM !== null && projectedMargin6hM <= 0) ||
    (marginM !== null && marginM <= 0.5)
  ) {
    streetRiskLevel = "WARNING";
  }

  return {
    nodeId,
    trigger,
    buntunCurrentM: Number(safeCurrentM.toFixed(2)),
    buntunRiseRateMPerHr: Number(effectiveRiseRate.toFixed(2)),
    marginM,
    projection6h,
    projectedStage6h,
    projectedMargin6hM,
    hoursToTrigger,
    approxInundationDepthM,
    outlook1to2d,
    streetRiskLevel,
  };
}