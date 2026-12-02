import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  evaluateStreetNodeSpatial,
  type SpatialForecastResult,
} from "@/lib/spatial.functions";
import { BUNTUN_STATION, type BuntunLiveResult } from "@/lib/buntun.functions";
import type { NoahStatus } from "@/lib/threat";
import type { Node } from "@/lib/types";

const DEFAULT_LINAO_NODE: Node = {
  node_id: "linao-01",
  gateway_id: "gw-tug-01",
  location_name: "Barangay Linao Street Node",
  latitude: 17.6322,
  longitude: 121.7165,
  baseline_depth_cm: 250,
};

interface Props {
  nodes: Node[];
  buntun: BuntunLiveResult | null;
  localRainMax3Pct: number;
  noahStatus: NoahStatus;
  pagasaSignal: number;
  sensorDepthM: number;
}

function formatPlainDiagnosis(rawLabel: string, deltaHM: number): string {
  const lower = rawLabel.toLowerCase();
  if (lower.includes("backflow") || lower.includes("overtop") || deltaHM <= 0) {
    return "River Overflow / Backflow Risk";
  }
  if (lower.includes("pluvial") || lower.includes("local") || lower.includes("runoff")) {
    return "Local Street Rain Accumulation";
  }
  if (lower.includes("compound") || lower.includes("combined")) {
    return "High River + Heavy Street Rain";
  }
  return "Normal — Rain Drains Freely";
}

function formatPlainBriefing(result: SpatialForecastResult, nodeName: string): string {
  const margin = Math.abs(result.deltaHM).toFixed(2);
  const river6h = result.buntunProjected6hM.toFixed(2);

  if (result.deltaHM <= 0) {
    return `${nodeName} is ${margin} m lower than the projected Cagayan River level (${river6h} m at Buntun Bridge). River water can back up into street drains—prepare for flooding and monitor water depth closely.`;
  }
  if (result.deltaHM <= 0.5) {
    return `${nodeName} is only ${margin} m above the projected Cagayan River level (${river6h} m at Buntun Bridge). Street drainage will slow down significantly if heavy rain occurs.`;
  }
  return `${nodeName} sits ${margin} m higher than the projected Cagayan River level (${river6h} m at Buntun Bridge), so street rainwater can drain freely into the river. No river flooding expected.`;
}

export function StreetSpatialCard({
  nodes,
  buntun,
  localRainMax3Pct,
  noahStatus,
  pagasaSignal,
  sensorDepthM,
}: Props) {
  const evaluateFn = useServerFn(evaluateStreetNodeSpatial);
  const availableNodes = nodes.length > 0 ? nodes : [DEFAULT_LINAO_NODE];
  const [selectedNodeId, setSelectedNodeId] = useState<string>(availableNodes[0].node_id);
  const [result, setResult] = useState<SpatialForecastResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [showTechDetails, setShowTechDetails] = useState(false);

  const activeNode =
    availableNodes.find((n) => n.node_id === selectedNodeId) ?? availableNodes[0];

  const runEvaluation = useCallback(async () => {
    setLoading(true);
    try {
      const res = await evaluateFn({
        data: {
          nodeId: activeNode.node_id,
          nodeName: activeNode.location_name,
          nodeLat: activeNode.latitude,
          nodeLon: activeNode.longitude,
          buntunCurrentM: buntun?.currentLevelM ?? 3.8,
          upstreamBasinRainMm6h: buntun?.upstreamBasinRainMm6h ?? 0,
          upstreamBasinRainMaxPct: buntun?.upstreamBasinRainMaxPct ?? 0,
          localRainMax3Pct,
          noahStatus,
          pagasaSignal,
          localSensorDepthM: sensorDepthM,
        },
      });
      setResult(res);
    } finally {
      setLoading(false);
    }
  }, [
    evaluateFn,
    activeNode,
    buntun,
    localRainMax3Pct,
    noahStatus,
    pagasaSignal,
    sensorDepthM,
  ]);

  useEffect(() => {
    runEvaluation();
  }, [runEvaluation]);

  const riskColor =
    result?.streetRiskLevel === "CRITICAL"
      ? "var(--color-risk-critical)"
      : result?.streetRiskLevel === "WARNING"
        ? "var(--color-risk-watch)"
        : "var(--color-risk-safe)";

  const netRiverChangeM = result ? result.deltaLBasinM + result.deltaLAdvisoryM : 0;

  return (
    <div className="panel p-3.5 sm:p-5">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-border pb-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight sm:text-base">
              Street Flood &amp; River Level Check
            </h2>
            <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              {result?.aiPowered ? "AI + Elevation Map" : "Elevation Model"}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Compares Cagayan River height at Buntun Bridge against{" "}
            <span className="font-medium text-foreground">{activeNode.location_name}</span>{" "}
            road elevation to show whether street water can drain safely.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTechDetails((prev) => !prev)}
            className="min-h-[34px] rounded-md border border-border bg-panel-elevated px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
          >
            {showTechDetails ? "Simple View" : "Hydraulic Math"}
          </button>

          {availableNodes.length > 1 && (
            <select
              value={activeNode.node_id}
              onChange={(e) => setSelectedNodeId(e.target.value)}
              className="min-h-[34px] rounded-md border border-border bg-panel-elevated px-2.5 py-1 font-mono text-xs"
            >
              {availableNodes.map((n) => (
                <option key={n.node_id} value={n.node_id}>
                  {n.location_name}
                </option>
              ))}
            </select>
          )}
          {result && (
            <span
              className={`ml-auto rounded-md border px-3 py-1 font-mono text-xs font-bold tracking-widest sm:ml-0 ${
                result.streetRiskLevel === "CRITICAL" ? "siren-flash" : ""
              }`}
              style={{
                color: riskColor,
                borderColor: riskColor,
                background: `color-mix(in oklch, ${riskColor} 14%, transparent)`,
              }}
            >
              {result.streetRiskLevel}
            </span>
          )}
        </div>
      </div>

      {result && (
        <div className="mt-3.5 grid grid-cols-1 gap-3.5 sm:mt-4 sm:gap-4 lg:grid-cols-[1.15fr_1fr]">
          {/* LEFT: Visual Buntun River Gauge + Street Outfall Cross-Section Chart */}
          <BuntunVisualChart
            result={result}
            buntun={buntun}
            showTechDetails={showTechDetails}
          />

          {/* RIGHT: Key Numbers + Situation Summary */}
          <div className="flex flex-col justify-between gap-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
              {/* Card 1: River Forecast */}
              <div className="panel-elevated p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {showTechDetails ? "Buntun +6h Level" : "River Forecast (6h)"}
                </div>
                <div className="mt-1 font-mono text-xl font-bold sm:text-2xl">
                  {result.buntunProjected6hM.toFixed(2)}
                  <span className="ml-0.5 text-xs font-normal text-muted-foreground">m</span>
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                  Now {result.buntunCurrentM.toFixed(2)}m ·{" "}
                  {netRiverChangeM > 0.01
                    ? `Rising +${netRiverChangeM.toFixed(2)}m`
                    : netRiverChangeM < -0.01
                      ? `Receding ${netRiverChangeM.toFixed(2)}m`
                      : "Steady"}
                </div>
              </div>

              {/* Card 2: Safety Margin Above River */}
              <div className="panel-elevated p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {showTechDetails ? "Drainage Buffer (ΔH)" : "Safety Margin Above River"}
                </div>
                <div
                  className="mt-1 font-mono text-xl font-bold sm:text-2xl"
                  style={{
                    color:
                      result.deltaHM <= 0
                        ? "var(--color-risk-critical)"
                        : result.deltaHM <= 0.5
                          ? "var(--color-risk-watch)"
                          : "var(--color-risk-safe)",
                  }}
                >
                  {result.deltaHM >= 0 ? "+" : ""}
                  {result.deltaHM.toFixed(2)}
                  <span className="ml-0.5 text-xs font-normal text-muted-foreground">m</span>
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                  {result.deltaHM <= 0
                    ? `River ${Math.abs(result.deltaHM).toFixed(2)}m above street`
                    : `Street ${result.deltaHM.toFixed(2)}m higher than river`}
                </div>
              </div>

              {/* Card 3: Flood Cause / Status */}
              <div className="panel-elevated p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {showTechDetails ? "Primary Diagnosis" : "Flood Cause / Status"}
                </div>
                <div className="mt-1 text-xs font-semibold leading-snug" style={{ color: riskColor }}>
                  {showTechDetails
                    ? result.primaryDriverLabel
                    : formatPlainDiagnosis(result.primaryDriverLabel, result.deltaHM)}
                </div>
                <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                  {showTechDetails
                    ? `ΔE: ${result.deltaEM >= 0 ? "+" : ""}${result.deltaEM.toFixed(1)}m ground diff`
                    : `Road height: ${result.deltaEM >= 0 ? "+" : ""}${result.deltaEM.toFixed(1)}m vs river`}
                </div>
              </div>
            </div>

            {/* Situation Summary / Tactical Briefing Box */}
            <div className="flex-1 rounded-md border border-border bg-panel-elevated/70 p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary">
                  {showTechDetails ? "Tactical Hydraulic Briefing" : "Situation Summary"}
                </span>
                <button
                  onClick={runEvaluation}
                  disabled={loading}
                  className="min-h-[30px] rounded border border-border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider hover:bg-panel disabled:opacity-50"
                >
                  {loading ? "Updating…" : "Refresh"}
                </button>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-foreground sm:text-sm">
                {showTechDetails
                  ? result.tacticalAssessment
                  : formatPlainBriefing(result, activeNode.location_name)}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Visual Buntun Stage & Outfall Elevation Chart                       */
/* ------------------------------------------------------------------ */

function BuntunVisualChart({
  result,
  buntun,
  showTechDetails,
}: {
  result: SpatialForecastResult;
  buntun: BuntunLiveResult | null;
  showTechDetails: boolean;
}) {
  const MAX_GAUGE_M = 15;
  const pct = (m: number) => Math.min(100, Math.max(2, (m / MAX_GAUGE_M) * 100));

  const maxAsl = Math.max(result.eStreetNodeM, result.eRiverProjectedM, 25);
  const aslPct = (m: number) => Math.min(100, Math.max(4, (m / maxAsl) * 100));

  const source = buntun?.source ?? "BASEFLOW-FALLBACK";
  const sourceBadge =
    source === "PAGASA-CRBFFWC"
      ? "LIVE PAGASA"
      : source === "OPEN-METEO-GLOFAS"
        ? `RIVER FLOW${buntun?.dischargeM3s ? ` · ${buntun.dischargeM3s.toLocaleString()} m³/s` : ""}`
        : "NORMAL BASELINE";

  return (
    <div className="panel-elevated flex flex-col justify-between gap-4 p-3.5 sm:p-4">
      {/* Chart 1: Buntun Bridge Station 11 Water Level vs PAGASA Thresholds */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-xs font-semibold">
            {showTechDetails
              ? "Buntun Bridge Stage (PAGASA Station 11)"
              : "Cagayan River Water Level (Buntun Bridge)"}
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {sourceBadge}
          </span>
        </div>

        <div className="mt-3 space-y-2.5">
          {/* Current Level Bar */}
          <div>
            <div className="mb-1 flex justify-between font-mono text-[11px]">
              <span className="text-muted-foreground">Current River Height</span>
              <span className="font-semibold text-foreground">
                {result.buntunCurrentM.toFixed(2)} m
              </span>
            </div>
            <div className="relative h-4 w-full overflow-hidden rounded bg-background/80">
              <div
                className="h-full rounded transition-all duration-500"
                style={{
                  width: `${pct(result.buntunCurrentM)}%`,
                  background: "var(--color-primary)",
                }}
              />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.alertM)} color="var(--color-risk-watch)" />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.alarmM)} color="var(--color-risk-danger)" />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.criticalM)} color="var(--color-risk-critical)" />
            </div>
          </div>

          {/* Projected +6h Level Bar */}
          <div>
            <div className="mb-1 flex justify-between font-mono text-[11px]">
              <span className="text-muted-foreground">Expected in 6 Hours</span>
              <span
                className="font-semibold"
                style={{
                  color:
                    result.buntunProjected6hM >= BUNTUN_STATION.criticalM
                      ? "var(--color-risk-critical)"
                      : result.buntunProjected6hM >= BUNTUN_STATION.alertM
                        ? "var(--color-risk-watch)"
                        : "var(--color-primary)",
                }}
              >
                {result.buntunProjected6hM.toFixed(2)} m
              </span>
            </div>
            <div className="relative h-4 w-full overflow-hidden rounded bg-background/80">
              <div
                className="h-full rounded transition-all duration-500"
                style={{
                  width: `${pct(result.buntunProjected6hM)}%`,
                  background:
                    result.buntunProjected6hM >= BUNTUN_STATION.alertM
                      ? "var(--color-risk-watch)"
                      : "oklch(0.72 0.16 210)",
                }}
              />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.alertM)} color="var(--color-risk-watch)" />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.alarmM)} color="var(--color-risk-danger)" />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.criticalM)} color="var(--color-risk-critical)" />
            </div>
          </div>
        </div>

        {/* Threshold Legend */}
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: "var(--color-risk-watch)" }} />
            Alert 11.0m
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: "var(--color-risk-danger)" }} />
            Alarm 12.0m
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: "var(--color-risk-critical)" }} />
            Critical 13.0m
          </span>
        </div>
      </div>

      {/* Chart 2: Elevation Head Comparison (Street Ground vs Projected River Surface) */}
      <div className="border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-xs font-semibold">
            {showTechDetails
              ? "Elevation Comparison (Meters Above Sea Level)"
              : "Street Ground vs. River Water Height"}
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {showTechDetails
              ? `ΔH = ${result.deltaHM >= 0 ? "+" : ""}${result.deltaHM.toFixed(2)}m`
              : `Clearance: ${result.deltaHM >= 0 ? "+" : ""}${result.deltaHM.toFixed(2)}m`}
          </span>
        </div>

        <div className="mt-2.5 space-y-2">
          <div>
            <div className="mb-1 flex justify-between font-mono text-[11px]">
              <span className="text-muted-foreground">
                {showTechDetails ? "Street Ground (E_street)" : "Street Ground Height"}
              </span>
              <span className="font-semibold text-foreground">{result.eStreetNodeM.toFixed(1)} m above sea</span>
            </div>
            <div className="h-3 w-full overflow-hidden rounded bg-background/80">
              <div
                className="h-full rounded"
                style={{ width: `${aslPct(result.eStreetNodeM)}%`, background: "var(--color-risk-safe)" }}
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex justify-between font-mono text-[11px]">
              <span className="text-muted-foreground">
                {showTechDetails ? "Projected River (E_river)" : "Projected River Height"}
              </span>
              <span
                className="font-semibold"
                style={{
                  color:
                    result.deltaHM <= 0 ? "var(--color-risk-critical)" : "var(--color-primary)",
                }}
              >
                {result.eRiverProjectedM.toFixed(2)} m above sea
              </span>
            </div>
            <div className="h-3 w-full overflow-hidden rounded bg-background/80">
              <div
                className="h-full rounded transition-all duration-500"
                style={{
                  width: `${aslPct(result.eRiverProjectedM)}%`,
                  background:
                    result.deltaHM <= 0 ? "var(--color-risk-critical)" : "var(--color-primary)",
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ThresholdMarker({ leftPct, color }: { leftPct: number; color: string }) {
  return (
    <span
      className="absolute bottom-0 top-0 w-[2px]"
      style={{ left: `${leftPct}%`, background: color }}
    />
  );
}

export default StreetSpatialCard;