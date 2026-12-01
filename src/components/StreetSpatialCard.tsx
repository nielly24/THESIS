import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  evaluateStreetNodeSpatial,
  type SpatialForecastResult,
} from "@/lib/spatial.functions";
import type { BuntunLiveResult } from "@/lib/buntun.functions";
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
              {result?.aiPowered ? "Gemini + DEM" : "Deterministic DEM"}
            </span>
          </div>
          <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
            CRBFFWC Buntun Projection · Open-Meteo Elevation ΔE · Head Delta ΔH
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

      {/* 4-Metric Hydraulic Telemetry Strip */}
      {result && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="panel-elevated p-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Buntun +6h Projected
              </div>
              <div className="mt-1 font-mono text-xl font-semibold">
                {result.buntunProjected6hM.toFixed(2)} m
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                Base {result.buntunCurrentM.toFixed(2)}m + ΔL{" "}
                {(result.deltaLBasinM + result.deltaLAdvisoryM).toFixed(2)}m
              </div>
            </div>

            <div className="panel-elevated p-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Elevation Delta (ΔE)
              </div>
              <div className="mt-1 font-mono text-xl font-semibold" style={{ color: "var(--color-primary)" }}>
                {result.deltaEM >= 0 ? "+" : ""}
                {result.deltaEM.toFixed(2)} m
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                Street {result.eStreetNodeM}m vs Buntun {result.eBuntunDatumM}m
              </div>
            </div>

            <div className="panel-elevated p-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Hydraulic Head (ΔH)
              </div>
              <div
                className="mt-1 font-mono text-xl font-semibold"
                style={{
                  color:
                    result.deltaHM <= 0
                      ? "var(--color-risk-critical)"
                      : result.deltaHM <= 0.25
                        ? "var(--color-risk-watch)"
                        : "var(--color-risk-safe)",
                }}
              >
                {result.deltaHM >= 0 ? "+" : ""}
                {result.deltaHM.toFixed(2)} m
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                {result.deltaHM <= 0 ? "Backflow breached (ΔH ≤ 0)" : "Gravity outfall buffer"}
              </div>
            </div>

            <div className="panel-elevated p-3">
              <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Flood Mechanism
              </div>
              <div className="mt-1 text-xs font-semibold leading-snug" style={{ color: riskColor }}>
                {result.primaryDriverLabel}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                E_river {result.eRiverProjectedM.toFixed(2)} m ASL
              </div>
            </div>
          </div>

          {/* Tactical Briefing */}
          <div className="mt-4 rounded-md border border-border bg-panel-elevated/70 p-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                Tactical Briefing · {activeNode.location_name}
              </span>
              <button
                onClick={runEvaluation}
                disabled={loading}
                className="rounded border border-border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider hover:bg-panel disabled:opacity-50"
              >
                {loading ? "Evaluating…" : "Re-evaluate"}
              </button>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-foreground">
              {result.tacticalAssessment}
            </p>
          </div>
        </>
      )}
    </div>
  );
}

export default StreetSpatialCard;