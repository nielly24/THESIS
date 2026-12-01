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

  return (
    <div className="panel p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight">
              Street-Level Hydraulic &amp; Spatial Analysis
            </h2>
            <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              {result?.aiPowered ? "Gemini AI + DEM" : "Deterministic DEM"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Compares Buntun Bridge river surge against{" "}
            <span className="font-medium text-foreground">{activeNode.location_name}</span>{" "}
            ground elevation to separate river backflow from local street rain.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {availableNodes.length > 1 && (
            <select
              value={activeNode.node_id}
              onChange={(e) => setSelectedNodeId(e.target.value)}
              className="rounded-md border border-border bg-panel-elevated px-2.5 py-1.5 font-mono text-xs"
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
              className={`rounded-md border px-3 py-1 font-mono text-xs font-bold tracking-widest ${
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
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.15fr_1fr]">
          {/* LEFT: Visual Buntun River Gauge + Street Outfall Cross-Section Chart */}
          <BuntunVisualChart result={result} buntun={buntun} />

          {/* RIGHT: Plain-English Key Numbers + Tactical Briefing */}
          <div className="flex flex-col justify-between gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="panel-elevated p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Buntun +6h Level
                </div>
                <div className="mt-1 font-mono text-2xl font-bold">
                  {result.buntunProjected6hM.toFixed(2)}
                  <span className="ml-0.5 text-xs font-normal text-muted-foreground">m</span>
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                  Now {result.buntunCurrentM.toFixed(2)}m (+
                  {(result.deltaLBasinM + result.deltaLAdvisoryM).toFixed(2)}m)
                </div>
              </div>

              <div className="panel-elevated p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Drainage Buffer (ΔH)
                </div>
                <div
                  className="mt-1 font-mono text-2xl font-bold"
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
                    ? "River higher than street"
                    : "Street safely above river"}
                </div>
              </div>

              <div className="panel-elevated p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Primary Diagnosis
                </div>
                <div className="mt-1 text-xs font-semibold leading-snug" style={{ color: riskColor }}>
                  {result.primaryDriverLabel}
                </div>
                <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                  ΔE: {result.deltaEM >= 0 ? "+" : ""}
                  {result.deltaEM.toFixed(1)}m ground diff
                </div>
              </div>
            </div>

            {/* Tactical Briefing Box */}
            <div className="flex-1 rounded-md border border-border bg-panel-elevated/70 p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary">
                  Tactical Action Briefing
                </span>
                <button
                  onClick={runEvaluation}
                  disabled={loading}
                  className="rounded border border-border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider hover:bg-panel disabled:opacity-50"
                >
                  {loading ? "Updating…" : "Refresh"}
                </button>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-foreground">
                {result.tacticalAssessment}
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
}: {
  result: SpatialForecastResult;
  buntun: BuntunLiveResult | null;
}) {
  // Scale Buntun Station 11 gauge from 0m to 15m (Critical is 13.0m)
  const MAX_GAUGE_M = 15;
  const pct = (m: number) => Math.min(100, Math.max(2, (m / MAX_GAUGE_M) * 100));

  // Scale Elevation Cross-Section (ASL)
  const maxAsl = Math.max(result.eStreetNodeM, result.eRiverProjectedM, 25);
  const aslPct = (m: number) => Math.min(100, Math.max(4, (m / maxAsl) * 100));

  const source = buntun?.source ?? "BASEFLOW-FALLBACK";
  const sourceBadge =
    source === "PAGASA-CRBFFWC"
      ? "LIVE CRBFFWC"
      : source === "OPEN-METEO-GLOFAS"
        ? `GLOFAS MODEL${buntun?.dischargeM3s ? ` · ${buntun.dischargeM3s.toLocaleString()} m³/s` : ""}`
        : "BASE FLOW DATUM";

  return (
    <div className="panel-elevated flex flex-col justify-between gap-4 p-4">
      {/* Chart 1: Buntun Bridge Station 11 Water Level vs PAGASA Thresholds */}
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            Buntun Bridge Stage (PAGASA Station 11)
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            {sourceBadge}
          </span>
        </div>

        <div className="mt-3 space-y-2.5">
          {/* Current Level Bar */}
          <div>
            <div className="mb-1 flex justify-between font-mono text-[11px]">
              <span className="text-muted-foreground">Current Level</span>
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
              {/* Threshold markers at 11m, 12m, 13m */}
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.alertM)} color="var(--color-risk-watch)" />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.alarmM)} color="var(--color-risk-danger)" />
              <ThresholdMarker leftPct={pct(BUNTUN_STATION.criticalM)} color="var(--color-risk-critical)" />
            </div>
          </div>

          {/* Projected +6h Level Bar */}
          <div>
            <div className="mb-1 flex justify-between font-mono text-[11px]">
              <span className="text-muted-foreground">Projected (+6h)</span>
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
        <div className="mt-2 flex flex-wrap gap-3 font-mono text-[10px] text-muted-foreground">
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
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold">
            Elevation Comparison (Meters Above Sea Level)
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            ΔH = {result.deltaHM >= 0 ? "+" : ""}
            {result.deltaHM.toFixed(2)}m
          </span>
        </div>

        <div className="mt-2.5 space-y-2">
          <div>
            <div className="mb-1 flex justify-between font-mono text-[11px]">
              <span className="text-muted-foreground">Street Ground (E_street)</span>
              <span className="font-semibold text-foreground">{result.eStreetNodeM.toFixed(1)} m ASL</span>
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
              <span className="text-muted-foreground">Projected River (E_river)</span>
              <span
                className="font-semibold"
                style={{
                  color:
                    result.deltaHM <= 0 ? "var(--color-risk-critical)" : "var(--color-primary)",
                }}
              >
                {result.eRiverProjectedM.toFixed(2)} m ASL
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