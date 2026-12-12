import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import type { FloodOutlook1to2Days, TimedStageReading } from "@/lib/buntunForecast";
import type { NoahStatus } from "@/lib/threat";
import {
  computeNodeTrigger,
  evaluateNodeStageMargin,
  type FloodObservation,
  type FloodType,
  type ObservationConfidence,
  type ObservationSource,
  type StageMarginEvaluation,
} from "@/lib/triggers";

export interface SpatialForecastInput {
  nodeId: string;
  nodeName: string;
  nodeLat: number;
  nodeLon: number;
  buntunCurrentM: number;
  buntunObservedAt?: string;
  buntunRiseRateMPerHr?: number;
  upstreamBasinRainMm6h: number;
  upstreamBasinRainMaxPct: number;
  localRainMax3Pct: number;
  noahStatus: NoahStatus;
  pagasaSignal: number;
  localSensorDepthM: number;
  outlook1to2d?: FloodOutlook1to2Days | null;
}

export interface SpatialForecastResult extends StageMarginEvaluation {
  /** @deprecated Alias kept for backward compatibility; equals marginM */
  deltaHM: number | null;
}

function getServerSupabase() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "";
  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY ??
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    "";
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

// In-memory fallback + deduplication guard across parallel node evaluations
const recentBuntunBuffer: TimedStageReading[] = [];
let lastPersistedReading: TimedStageReading | null = null;

function appendMemoryReading(sample: TimedStageReading) {
  const last = recentBuntunBuffer[recentBuntunBuffer.length - 1];
  if (!last || sample.recordedAtMs - last.recordedAtMs >= 5 * 60_000) {
    recentBuntunBuffer.push(sample);
  } else {
    recentBuntunBuffer[recentBuntunBuffer.length - 1] = sample;
  }

  const cutoff = Date.now() - 12 * 3_600_000;
  while (recentBuntunBuffer.length > 0 && recentBuntunBuffer[0].recordedAtMs < cutoff) {
    recentBuntunBuffer.shift();
  }
}

async function syncAndFetchRecentBuntunReadings(
  stageM: number,
  observedAtIso?: string,
): Promise<TimedStageReading[]> {
  const parsedMs = observedAtIso ? Date.parse(observedAtIso) : Number.NaN;
  const recordedAtMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();

  if (Number.isFinite(stageM) && stageM > 0) {
    appendMemoryReading({ stageM, recordedAtMs });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return [...recentBuntunBuffer];
  }

  try {
    // Persist to Supabase at most once every 10 mins unless stage shifted >= 0.02m
    const shouldPersist =
      Number.isFinite(stageM) &&
      stageM > 0 &&
      (!lastPersistedReading ||
        recordedAtMs - lastPersistedReading.recordedAtMs >= 10 * 60_000 ||
        Math.abs(stageM - lastPersistedReading.stageM) >= 0.02);

    if (shouldPersist) {
      lastPersistedReading = { stageM, recordedAtMs };
      await supabase.from("buntun_readings").insert({
        stage_m: Number(stageM.toFixed(2)),
        recorded_at: new Date(recordedAtMs).toISOString(),
        source: observedAtIso ? "pagasa_buntun" : "hydrocast_poll",
      });
    }

    const cutoffIso = new Date(Date.now() - 12 * 3_600_000).toISOString();
    const { data, error } = await supabase
      .from("buntun_readings")
      .select("stage_m, recorded_at")
      .gte("recorded_at", cutoffIso)
      .order("recorded_at", { ascending: true })
      .limit(100);

    if (error || !data) {
      return [...recentBuntunBuffer];
    }

    const combined: TimedStageReading[] = [
      ...recentBuntunBuffer,
      ...data.map((row) => ({
        stageM: Number(row.stage_m),
        recordedAtMs: Date.parse(String(row.recorded_at)),
      })),
    ].filter((r) => Number.isFinite(r.stageM) && Number.isFinite(r.recordedAtMs));

    return combined;
  } catch {
    return [...recentBuntunBuffer];
  }
}

async function fetchObservationsForNode(nodeId?: string): Promise<FloodObservation[]> {
  const supabase = getServerSupabase();
  if (!supabase) return [];

  let query = supabase
    .from("flood_observations")
    .select("*")
    .order("entered_at", { ascending: false });

  if (nodeId) {
    query = query.eq("node_id", nodeId);
  }

  const { data, error } = await query;
  if (error || !data) return [];
  return data as FloodObservation[];
}

export const evaluateStreetNodeSpatial = createServerFn({ method: "POST" })
  .inputValidator((data: SpatialForecastInput) => data)
  .handler(async ({ data }): Promise<SpatialForecastResult> => {
    const [observations, recentBuntunReadings] = await Promise.all([
      fetchObservationsForNode(data.nodeId),
      syncAndFetchRecentBuntunReadings(data.buntunCurrentM, data.buntunObservedAt),
    ]);

    const trigger = computeNodeTrigger(data.nodeId, observations);

    const evaluation = evaluateNodeStageMargin({
      nodeId: data.nodeId,
      trigger,
      buntunCurrentM: data.buntunCurrentM,
      buntunRiseRateMPerHr: data.buntunRiseRateMPerHr ?? 0,
      recentBuntunReadings,
      outlook1to2d: data.outlook1to2d ?? null,
      upstreamBasinRainMm6h: data.upstreamBasinRainMm6h,
      localRainMax3Pct: data.localRainMax3Pct,
      noahStatus: data.noahStatus,
      pagasaSignal: data.pagasaSignal,
      localSensorDepthM: data.localSensorDepthM,
    });

    return {
      ...evaluation,
      deltaHM: evaluation.marginM,
    };
  });

export const listFloodObservations = createServerFn({ method: "GET" }).handler(
  async (): Promise<FloodObservation[]> => {
    return fetchObservationsForNode();
  },
);

export interface CreateObservationInput {
  node_id: string;
  buntun_stage_m: number;
  observed_date: string;
  event_name: string;
  source: ObservationSource;
  flood_type: FloodType;
  depth_cm?: number | null;
  confidence: ObservationConfidence;
  status?: "active" | "pending";
  notes?: string | null;
  entered_by?: string;
}

export const createFloodObservation = createServerFn({ method: "POST" })
  .inputValidator((data: CreateObservationInput) => data)
  .handler(async ({ data }) => {
    if (data.buntun_stage_m < 1.0 || data.buntun_stage_m > 20.0) {
      throw new Error("Buntun stage must be between 1.0 m and 20.0 m.");
    }
    const supabase = getServerSupabase();
    if (!supabase) {
      throw new Error("Supabase environment variables are missing.");
    }

    const { data: inserted, error } = await supabase
      .from("flood_observations")
      .insert({
        node_id: data.node_id,
        buntun_stage_m: Number(data.buntun_stage_m.toFixed(2)),
        observed_date: data.observed_date,
        event_name: data.event_name.trim(),
        source: data.source,
        flood_type: data.flood_type,
        depth_cm: typeof data.depth_cm === "number" ? data.depth_cm : null,
        confidence: data.confidence,
        status: data.status ?? "active",
        notes: data.notes?.trim() || null,
        entered_by: data.entered_by?.trim() || "admin",
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return inserted as FloodObservation;
  });

export const updateFloodObservationStatus = createServerFn({ method: "POST" })
  .inputValidator(
    (data: {
      id: string;
      status: "active" | "superseded";
      flood_type?: FloodType;
      confidence?: ObservationConfidence;
      actor?: string;
      reason?: string;
    }) => data,
  )
  .handler(async ({ data }) => {
    const supabase = getServerSupabase();
    if (!supabase) {
      throw new Error("Supabase environment variables are missing.");
    }

    const patch: Record<string, unknown> = {
      status: data.status,
    };
    if (data.flood_type) patch.flood_type = data.flood_type;
    if (data.confidence) patch.confidence = data.confidence;

    if (data.status === "superseded") {
      patch.superseded_at = new Date().toISOString();
      patch.superseded_by = data.actor ?? "admin";
      patch.supersede_reason = data.reason ?? "Superseded via admin panel";
    } else {
      patch.superseded_at = null;
      patch.superseded_by = null;
      patch.supersede_reason = null;
    }

    const { data: updated, error } = await supabase
      .from("flood_observations")
      .update(patch)
      .eq("id", data.id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return updated as FloodObservation;
  });

const MIN_TRIGGER_DEPTH_CM = 5.0;
const ELEVATED_BUNTUN_STAGE_M = 5.5;
const MIN_BUNTUN_RISE_M_PER_HR = 0.05;
const AUTO_OBS_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export interface AutoSensorObservationInput {
  nodeId: string;
  nodeName: string;
  buntunCurrentM: number;
  buntunRiseRateMPerHr?: number;
  sensorDepthCm: number;
}

export const recordAutoSensorObservation = createServerFn({ method: "POST" })
  .inputValidator((data: AutoSensorObservationInput) => data)
  .handler(async ({ data }) => {
    const riseRate = data.buntunRiseRateMPerHr ?? 0;
    const riverElevated =
      data.buntunCurrentM >= ELEVATED_BUNTUN_STAGE_M ||
      riseRate >= MIN_BUNTUN_RISE_M_PER_HR;

    // Ignore dry readings or local rain ponding when Buntun Bridge is at normal baseline
    if (data.sensorDepthCm < MIN_TRIGGER_DEPTH_CM || !riverElevated) {
      return { created: false as const, reason: "Threshold not met" };
    }

    const supabase = getServerSupabase();
    if (!supabase) {
      return { created: false as const, reason: "Supabase not configured" };
    }

    const cooldownCutoff = new Date(Date.now() - AUTO_OBS_COOLDOWN_MS).toISOString();

    // Skip if this node already has a pending sensor event or one logged in the last 12h
    const { data: existing } = await supabase
      .from("flood_observations")
      .select("id")
      .eq("node_id", data.nodeId)
      .eq("source", "own_sensor")
      .or(`status.eq.pending,entered_at.gte.${cooldownCutoff}`)
      .limit(1);

    if (existing && existing.length > 0) {
      return { created: false as const, reason: "Pending or recent observation exists" };
    }

    // Format date in Asia/Manila (UTC+8)
    const manilaDate = new Date(Date.now() + 8 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const { data: inserted, error } = await supabase
      .from("flood_observations")
      .insert({
        node_id: data.nodeId,
        buntun_stage_m: Number(data.buntunCurrentM.toFixed(2)),
        observed_date: manilaDate,
        event_name: `Sensor water onset (${data.sensorDepthCm.toFixed(1)} cm)`,
        source: "own_sensor",
        flood_type: "river_overflow",
        depth_cm: Number(data.sensorDepthCm.toFixed(1)),
        confidence: "medium",
        status: "pending",
        notes: `Auto-captured when ${data.nodeName} reached ${data.sensorDepthCm.toFixed(1)} cm while Buntun Bridge read ${data.buntunCurrentM.toFixed(2)} m.`,
        entered_by: "system:esp32-detector",
      })
      .select("*")
      .single();

    if (error) {
      return { created: false as const, reason: error.message };
    }

    return { created: true as const, observation: inserted as FloodObservation };
  });