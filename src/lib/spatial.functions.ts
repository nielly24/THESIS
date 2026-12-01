import { createServerFn } from "@tanstack/react-start";
import { BUNTUN_STATION } from "./buntun.functions";
import type { NoahStatus } from "./threat";

export interface SpatialEvaluationInput {
  nodeId: string;
  nodeName: string;
  nodeLat: number;
  nodeLon: number;
  buntunCurrentM: number;
  upstreamBasinRainMm6h: number;
  upstreamBasinRainMaxPct: number;
  localRainMax3Pct: number;
  noahStatus: NoahStatus;
  pagasaSignal: number;
  localSensorDepthM: number; // ESP32 depth (simulated slider or live node)
}

export type FloodMechanism =
  | "RIVERINE_BACKFLOW"
  | "URBAN_FLASH_FLOODING"
  | "COMPOUND_FLOODING"
  | "NORMAL_CONDITIONS";

export interface SpatialForecastResult {
  // Stage 2: Deterministic 6-hour Buntun projection
  buntunCurrentM: number;
  deltaLBasinM: number;
  deltaLAdvisoryM: number;
  buntunProjected6hM: number;

  // Stage 3: Elevation & Hydraulic Head Delta
  eBuntunDatumM: number;
  eStreetNodeM: number;
  deltaEM: number; // E_node - E_buntun
  eRiverProjectedM: number; // E_buntun + L_projected
  deltaHM: number; // E_street - E_river (<= 0 means backflow threshold breached)

  // Stage 4: Classification & Gemini Tactical Analysis
  streetRiskLevel: "NORMAL" | "WARNING" | "CRITICAL";
  mechanism: FloodMechanism;
  primaryDriverLabel: string;
  tacticalAssessment: string;
  aiPowered: boolean;
}

const elevationCache = new Map<string, { eNode: number; eBuntun: number }>();

async function fetchElevationPair(nodeLat: number, nodeLon: number): Promise<{ eNode: number; eBuntun: number }> {
  const key = `${nodeLat.toFixed(5)},${nodeLon.toFixed(5)}`;
  const cached = elevationCache.get(key);
  if (cached) return cached;

  try {
    // Single Open-Meteo Elevation API call with both Node and Buntun coordinates
    const url =
      `https://api.open-meteo.com/v1/elevation` +
      `?latitude=${nodeLat},${BUNTUN_STATION.lat}` +
      `&longitude=${nodeLon},${BUNTUN_STATION.lon}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Elevation API ${res.status}`);
    const json = (await res.json()) as { elevation?: number[] };
    const eNode = json.elevation?.[0] ?? 17.5;
    const eBuntun = json.elevation?.[1] ?? 15.0;
    const pair = { eNode: Math.round(eNode * 100) / 100, eBuntun: Math.round(eBuntun * 100) / 100 };
    elevationCache.set(key, pair);
    return pair;
  } catch {
    // Safe fallback elevations for Tuguegarao / Buntun if offline
    return { eNode: 17.5, eBuntun: 15.0 };
  }
}

/**
 * Stage 2 & 3: Pure Deterministic Hydraulics
 * L_projected(t+6) = L_buntun + ΔL_basin + ΔL_advisory
 * ΔH = E_street - (E_buntun_datum + L_projected)
 */
export function computeDeterministicHydraulics(
  input: SpatialEvaluationInput,
  eNode: number,
  eBuntun: number,
) {
  // ΔL_basin: upstream Cagayan/Isabela watershed rainfall contribution over 6h
  const deltaLBasinM = Math.round(
    ((input.upstreamBasinRainMaxPct / 100) * 0.65 + input.upstreamBasinRainMm6h * 0.04) * 100,
  ) / 100;

  // ΔL_advisory: stepped surge offsets from PAGASA TCWS and flood advisories
  const advisoryOffset =
    input.noahStatus === "CRITICAL" ? 1.4 : input.noahStatus === "WARNING" ? 0.65 : 0;
  const signalOffset = input.pagasaSignal >= 3 ? 1.2 : input.pagasaSignal === 2 ? 0.6 : input.pagasaSignal === 1 ? 0.25 : 0;
  const deltaLAdvisoryM = Math.round((advisoryOffset + signalOffset) * 100) / 100;

  const buntunProjected6hM = Math.round((input.buntunCurrentM + deltaLBasinM + deltaLAdvisoryM) * 100) / 100;

  const deltaEM = Math.round((eNode - eBuntun) * 100) / 100;
  const eRiverProjectedM = Math.round((eBuntun + buntunProjected6hM) * 100) / 100;
  const deltaHM = Math.round((eNode - eRiverProjectedM) * 100) / 100;

  // Deterministic classification of flooding mechanism
  const backflowThreat = deltaHM <= 0.25; // River stage equal to, above, or within 25 cm of street outfall
  const localRunoffThreat = input.localRainMax3Pct >= 75 || input.localSensorDepthM >= 0.4;

  let mechanism: FloodMechanism = "NORMAL_CONDITIONS";
  let streetRiskLevel: "NORMAL" | "WARNING" | "CRITICAL" = "NORMAL";

  if (backflowThreat && localRunoffThreat) {
    mechanism = "COMPOUND_FLOODING";
    streetRiskLevel = "CRITICAL";
  } else if (backflowThreat) {
    mechanism = "RIVERINE_BACKFLOW";
    streetRiskLevel = deltaHM <= 0 ? "CRITICAL" : "WARNING";
  } else if (localRunoffThreat) {
    mechanism = "URBAN_FLASH_FLOODING";
    streetRiskLevel = input.localSensorDepthM >= 0.8 || input.localRainMax3Pct >= 90 ? "CRITICAL" : "WARNING";
  }

  return {
    deltaLBasinM,
    deltaLAdvisoryM,
    buntunProjected6hM,
    deltaEM,
    eRiverProjectedM,
    deltaHM,
    mechanism,
    streetRiskLevel,
  };
}

const DRIVER_LABELS: Record<FloodMechanism, string> = {
  RIVERINE_BACKFLOW: "Riverine Backflow (Buntun Outfall Surge)",
  URBAN_FLASH_FLOODING: "Urban Flash Flooding (Local Surface Runoff)",
  COMPOUND_FLOODING: "Compound Flooding (River Backflow + Heavy Runoff)",
  NORMAL_CONDITIONS: "Normal Drainage Gravity Flow",
};

export const evaluateStreetNodeSpatial = createServerFn({ method: "POST" })
  .inputValidator((data: SpatialEvaluationInput) => data)
  .handler(async ({ data }): Promise<SpatialForecastResult> => {
    const { eNode, eBuntun } = await fetchElevationPair(data.nodeLat, data.nodeLon);
    const hyd = computeDeterministicHydraulics(data, eNode, eBuntun);

    const fallbackAssessment = buildDeterministicAssessment(data, hyd, eNode, eBuntun);
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return {
        buntunCurrentM: data.buntunCurrentM,
        deltaLBasinM: hyd.deltaLBasinM,
        deltaLAdvisoryM: hyd.deltaLAdvisoryM,
        buntunProjected6hM: hyd.buntunProjected6hM,
        eBuntunDatumM: eBuntun,
        eStreetNodeM: eNode,
        deltaEM: hyd.deltaEM,
        eRiverProjectedM: hyd.eRiverProjectedM,
        deltaHM: hyd.deltaHM,
        streetRiskLevel: hyd.streetRiskLevel,
        mechanism: hyd.mechanism,
        primaryDriverLabel: DRIVER_LABELS[hyd.mechanism],
        tacticalAssessment: fallbackAssessment,
        aiPowered: false,
      };
    }

    const prompt = `You are HydroCast's Edge-AI Spatial Hydrologist for ${data.nodeName} in Tuguegarao City.
All hydraulic numbers below were computed deterministically—do NOT alter them:
- Buntun Current Level (L_buntun): ${data.buntunCurrentM} m | Projected +6h Level (L_projected): ${hyd.buntunProjected6hM} m
- Buntun Ground Datum (E_buntun): ${eBuntun} m ASL | Street Node Elevation (E_street): ${eNode} m ASL
- Elevation Delta (ΔE): ${hyd.deltaEM >= 0 ? "+" : ""}${hyd.deltaEM} m
- Projected River Surface Elevation (E_river): ${hyd.eRiverProjectedM} m ASL
- Hydraulic Head Delta (ΔH = E_street - E_river): ${hyd.deltaHM >= 0 ? "+" : ""}${hyd.deltaHM} m (<= 0 m means river water pushes backwards into street storm drains)
- Local Open-Meteo Rain Probability (next 3h): ${data.localRainMax3Pct}% | PAGASA Flood Advisory: ${data.noahStatus}
- Local ESP32 Street Ultrasonic Depth: ${data.localSensorDepthM.toFixed(2)} m
- Deterministic Mechanism Classification: ${hyd.mechanism}

Write a concise 2-sentence tactical briefing for the Barangay Captain explaining WHY ${data.nodeName} is safe or flooding (explicitly contrasting riverine backflow vs. local surface runoff using ΔH) and what action to take in the next 2–6 hours. Output plain text only, no markdown.`;

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        },
      );
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) throw new Error("Empty Gemini response");

      return {
        buntunCurrentM: data.buntunCurrentM,
        deltaLBasinM: hyd.deltaLBasinM,
        deltaLAdvisoryM: hyd.deltaLAdvisoryM,
        buntunProjected6hM: hyd.buntunProjected6hM,
        eBuntunDatumM: eBuntun,
        eStreetNodeM: eNode,
        deltaEM: hyd.deltaEM,
        eRiverProjectedM: hyd.eRiverProjectedM,
        deltaHM: hyd.deltaHM,
        streetRiskLevel: hyd.streetRiskLevel,
        mechanism: hyd.mechanism,
        primaryDriverLabel: DRIVER_LABELS[hyd.mechanism],
        tacticalAssessment: text,
        aiPowered: true,
      };
    } catch {
      return {
        buntunCurrentM: data.buntunCurrentM,
        deltaLBasinM: hyd.deltaLBasinM,
        deltaLAdvisoryM: hyd.deltaLAdvisoryM,
        buntunProjected6hM: hyd.buntunProjected6hM,
        eBuntunDatumM: eBuntun,
        eStreetNodeM: eNode,
        deltaEM: hyd.deltaEM,
        eRiverProjectedM: hyd.eRiverProjectedM,
        deltaHM: hyd.deltaHM,
        streetRiskLevel: hyd.streetRiskLevel,
        mechanism: hyd.mechanism,
        primaryDriverLabel: DRIVER_LABELS[hyd.mechanism],
        tacticalAssessment: fallbackAssessment,
        aiPowered: false,
      };
    }
  });

function buildDeterministicAssessment(
  data: SpatialEvaluationInput,
  hyd: ReturnType<typeof computeDeterministicHydraulics>,
  eNode: number,
  eBuntun: number,
): string {
  if (hyd.mechanism === "COMPOUND_FLOODING") {
    return `Projected Buntun stage (${hyd.buntunProjected6hM} m, E_river ${hyd.eRiverProjectedM} m ASL) breaches ${data.nodeName}'s outfall elevation (${eNode} m ASL, ΔH = ${hyd.deltaHM} m) while local rain (${data.localRainMax3Pct}%) drives heavy surface runoff. Initiate pre-emptive low-lying evacuation and barricade storm-drain backflow zones immediately.`;
  }
  if (hyd.mechanism === "RIVERINE_BACKFLOW") {
    return `Cagayan River stage at Buntun (${hyd.buntunProjected6hM} m projected) reduces hydraulic head delta to ΔH = ${hyd.deltaHM} m against ${data.nodeName} (${eNode} m vs Buntun ${eBuntun} m ASL), causing river water to back up through drainage culverts even without heavy local rain. Monitor culvert outfalls and alert residents in depressed street sections.`;
  }
  if (hyd.mechanism === "URBAN_FLASH_FLOODING") {
    return `River elevation remains safely below ${data.nodeName} (ΔH = +${hyd.deltaHM} m), so flooding is driven by local surface runoff (${data.localRainMax3Pct}% rain probability, ${data.localSensorDepthM.toFixed(2)} m street sensor depth) overwhelming storm drains. Clear street catch basins and warn motorists of localized ponding.`;
  }
  return `${data.nodeName} maintains a positive hydraulic head buffer of +${hyd.deltaHM} m above projected Cagayan River stage (${hyd.buntunProjected6hM} m at Buntun), allowing normal gravity drainage. Continue routine telemetry monitoring.`;
}