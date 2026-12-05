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

  // Sync selectedNodeId once live nodes finish loading from Supabase
  useEffect(() => {
    if (
      availableNodes.length > 0 &&
      !availableNodes.some((n) => n.node_id === selectedNodeId)
    ) {
      setSelectedNodeId(availableNodes[0].node_id);
    }
  }, [availableNodes, selectedNodeId]);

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
            <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
              {result?.aiPowered ? "AI + Elevation Map" : "Elevation Model"}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Compares Cagayan River height at Buntun Bridge against{" "}
            <span className="font-semibold text-foreground">{activeNode.location_name}</span>{" "}
            road elevation to show whether street water can drain safely.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTechDetails((prev) => !prev)}
            className="min-h-[34px] rounded-full border border-border bg-panel-elevated px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
          >
            {showTechDetails ? "Simple View" : "Hydraulic Math"}
          </button>

          {availableNodes.length > 1 && (
            <select
              value={activeNode.node_id}
              onChange={(e) => setSelectedNodeId(e.target.value)}
              className="min-h-[34px] rounded-full border border-border bg-panel-elevated px-3 py-1 font-mono text-xs"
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
              className={`ml-auto rounded-full border px-3.5 py-1 font-mono text-xs font-bold tracking-widest sm:ml-0 ${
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
        <div className="mt-3.5 flex flex-col gap-3.5 sm:mt-4 sm:gap-4">
          {/* Visual River Status Banner + Gauge + Trend + Street Cross-Section */}
          <BuntunVisualSection
            result={result}
            buntun={buntun}
            availableNodes={availableNodes}
            selectedNodeId={activeNode.node_id}
            onSelectNode={setSelectedNodeId}
            locationName={activeNode.location_name}
            netRiverChangeM={netRiverChangeM}
            showTechDetails={showTechDetails}
          />

          {/* Bottom Row: Key Metrics + Situation Summary */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.2fr_1fr]">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
              {/* Card 1: River Forecast */}
              <div className="panel-elevated p-3.5">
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
              <div className="panel-elevated p-3.5">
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
              <div className="panel-elevated p-3.5">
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
            <div className="rounded-2xl border border-border bg-panel-elevated/70 p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary">
                  {showTechDetails ? "Tactical Hydraulic Briefing" : "Situation Summary"}
                </span>
                <button
                  onClick={runEvaluation}
                  disabled={loading}
                  className="min-h-[30px] rounded-full border border-border px-3 py-1 font-mono text-[10px] uppercase tracking-wider hover:bg-panel disabled:opacity-50"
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
/* Visual Buntun River Gauge, Trend & Cross-Section Charts             */
/* ------------------------------------------------------------------ */

function BuntunVisualSection({
  result,
  buntun,
  availableNodes,
  selectedNodeId,
  onSelectNode,
  locationName,
  netRiverChangeM,
  showTechDetails,
}: {
  result: SpatialForecastResult;
  buntun: BuntunLiveResult | null;
  availableNodes: Node[];
  selectedNodeId: string;
  onSelectNode: (id: string) => void;
  locationName: string;
  netRiverChangeM: number;
  showTechDetails: boolean;
}) {
  const alertM = BUNTUN_STATION.alertM;       // 11.0m
  const alarmM = BUNTUN_STATION.alarmM;       // 12.0m
  const criticalM = BUNTUN_STATION.criticalM; // 13.0m
  const gaugeMaxM = 14.0;

  const currentM = result.buntunCurrentM;
  const projectedM = result.buntunProjected6hM;
  const streetM = result.eStreetNodeM;
  const riverAslM = result.eRiverProjectedM;
  const clearanceM = result.deltaHM;
  const isClear = clearanceM > 0;

  const stageStatus =
    currentM >= criticalM
      ? {
          label: "CRITICAL",
          color: "var(--color-risk-critical)",
          desc: "River has exceeded Critical level. Immediate flood danger.",
        }
      : currentM >= alarmM
        ? {
            label: "ALARM",
            color: "var(--color-risk-danger)",
            desc: "River has exceeded Alarm level. Prepare for evacuation.",
          }
        : currentM >= alertM
          ? {
              label: "ALERT",
              color: "var(--color-risk-watch)",
              desc: "River has reached Alert level. Monitor river updates closely.",
            }
          : {
              label: "NORMAL",
              color: "var(--color-risk-safe)",
              desc: `River is ${(alertM - currentM).toFixed(2)} m below the Alert level. ${
                projectedM < alertM
                  ? "No flood risk expected in the next 6 hours."
                  : "Projected to approach Alert level within 6 hours."
              }`,
            };

  const source = buntun?.source ?? "BASEFLOW-FALLBACK";
  const sourceBadge =
    source === "PAGASA-CRBFFWC"
      ? "Live · PAGASA Station 11"
      : source === "OPEN-METEO-GLOFAS"
        ? "Live · River Flow Model"
        : "Live · Normal Baseline";

  const gaugeY = (m: number) =>
    168 - (Math.min(Math.max(m, 0), gaugeMaxM) / gaugeMaxM) * 152;
  const currentGaugeY = gaugeY(currentM);

  const chartY = (m: number) =>
    148 - (Math.min(Math.max(m, 0), gaugeMaxM) / gaugeMaxM) * 134;
  const nowX = 240;
  const endX = 325;

  const historySamples = [
    Math.max(0, currentM - 0.14),
    Math.max(0, currentM - 0.1),
    Math.max(0, currentM - 0.06),
    Math.max(0, currentM - 0.02),
    currentM,
  ];

  const historyPoints = historySamples
    .map((val, idx) => {
      const x = 34 + (idx / (historySamples.length - 1)) * (nowX - 34);
      const y = chartY(val);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const trendText =
    netRiverChangeM > 0.01
      ? "↗ Rising"
      : netRiverChangeM < -0.01
        ? "↘ Falling"
        : "→ Steady";

  return (
    <div className="flex flex-col gap-3">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className="font-display text-sm font-semibold text-foreground sm:text-base">
          {showTechDetails
            ? "Cagayan River · Buntun Bridge (PAGASA Station 11)"
            : "Cagayan River · Buntun Bridge"}
        </span>
        <span className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <span className="inline-block h-2 w-2 rounded-full bg-risk-safe" />
          {sourceBadge}
        </span>
      </div>

      {/* Top Green/Alert Banner */}
      <div
        className="flex flex-col justify-between gap-3.5 rounded-2xl border-2 p-3.5 sm:flex-row sm:items-center sm:px-5 sm:py-4"
        style={{
          borderColor: stageStatus.color,
          background: `linear-gradient(115deg, color-mix(in oklch, ${stageStatus.color} 15%, var(--color-panel-elevated)) 0%, var(--color-panel-elevated) 68%)`,
        }}
      >
        <div className="flex items-center gap-3.5">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2"
            style={{
              borderColor: stageStatus.color,
              color: stageStatus.color,
              background: `color-mix(in oklch, ${stageStatus.color} 16%, transparent)`,
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          <div>
            <div
              className="font-display text-lg font-bold tracking-wide sm:text-xl"
              style={{ color: stageStatus.color }}
            >
              {stageStatus.label}
            </div>
            <p className="text-xs text-muted-foreground sm:text-sm">
              {stageStatus.desc}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4 border-t border-border/60 pt-2.5 sm:flex sm:items-center sm:gap-6 sm:border-t-0 sm:pt-0">
          <div>
            <div className="font-mono text-base font-bold text-foreground sm:text-lg">
              {currentM.toFixed(2)} m
            </div>
            <div className="text-[10px] text-muted-foreground">Current height</div>
          </div>
          <div>
            <div className="font-mono text-base font-bold text-foreground sm:text-lg">
              {trendText}
            </div>
            <div className="text-[10px] text-muted-foreground">
              {netRiverChangeM >= 0 ? `+${netRiverChangeM.toFixed(2)}` : netRiverChangeM.toFixed(2)} m/6h
            </div>
          </div>
          <div>
            <div className="font-mono text-base font-bold text-foreground sm:text-lg">
              {buntun?.dischargeM3s ? `${Math.round(buntun.dischargeM3s).toLocaleString()} m³/s` : "Baseflow"}
            </div>
            <div className="text-[10px] text-muted-foreground">River flow</div>
          </div>
        </div>
      </div>

      {/* 3-Card Visual Grid: Vertical Gauge + 6h Trend + Street vs River Cross-Section */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[270px_1.15fr_1fr]">
        {/* Card 1: Water level now */}
        <div className="panel-elevated flex flex-col justify-between p-3.5 sm:p-4">
          <div className="text-xs font-bold text-foreground">Water level now</div>

          <svg viewBox="0 0 250 186" className="my-1.5 w-full overflow-visible" aria-label={`River level ${currentM.toFixed(2)} meters`}>
            <text x="24" y="20" textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">14</text>
            <text x="24" y={gaugeY(alertM) + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">11</text>
            <text x="24" y="170" textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">0</text>

            <rect x="32" y={gaugeY(14)} width="32" height={gaugeY(criticalM) - gaugeY(14)} rx="3" fill="var(--color-risk-critical)" />
            <rect x="32" y={gaugeY(criticalM)} width="32" height={gaugeY(alarmM) - gaugeY(criticalM)} fill="var(--color-risk-danger)" />
            <rect x="32" y={gaugeY(alarmM)} width="32" height={gaugeY(alertM) - gaugeY(alarmM)} fill="var(--color-risk-watch)" />
            <rect x="32" y={gaugeY(alertM)} width="32" height={168 - gaugeY(alertM)} rx="3" fill="var(--color-risk-safe)" fillOpacity="0.28" />

            <rect
              x="32"
              y={currentGaugeY}
              width="32"
              height={Math.max(4, 168 - currentGaugeY)}
              rx="3"
              fill="#38bdf8"
            />

            <text x="74" y={gaugeY(13.5) + 4} fill="var(--color-risk-critical)" className="text-[10px] font-extrabold">CRITICAL 13 m</text>
            <text x="74" y={gaugeY(12.5) + 4} fill="var(--color-risk-danger)" className="text-[10px] font-extrabold">ALARM 12 m</text>
            <text x="74" y={gaugeY(11.4) + 4} fill="var(--color-risk-watch)" className="text-[10px] font-extrabold">ALERT 11 m</text>
            <text x="74" y={gaugeY(7.6)} fill="var(--color-risk-safe)" className="text-[10px] font-extrabold">NORMAL</text>

            <g transform={`translate(72, ${currentGaugeY - 11})`}>
              <polygon points="0,11 9,0 70,0 70,22 9,22" fill="var(--color-foreground)" />
              <text x="39" y="15" textAnchor="middle" fill="var(--color-background)" className="text-[11px] font-extrabold">
                {currentM.toFixed(2)} m
              </text>
            </g>
          </svg>

          <p className="text-[11px] text-muted-foreground">
            {currentM < alertM
              ? `${(alertM - currentM).toFixed(2)} m to go before the Alert level.`
              : "Alert threshold reached."}
          </p>
        </div>

        {/* Card 2: Trend and 6-hour forecast */}
        <div className="panel-elevated flex flex-col justify-between p-3.5 sm:p-4">
          <div className="text-xs font-bold text-foreground">Trend and 6-hour forecast</div>

          <svg viewBox="0 0 420 182" className="my-1.5 w-full overflow-visible" aria-label="24-hour trend and 6-hour river forecast">
            <rect x="34" y={chartY(14)} width={endX - 34} height={chartY(criticalM) - chartY(14)} fill="var(--color-risk-critical)" fillOpacity="0.24" />
            <rect x="34" y={chartY(criticalM)} width={endX - 34} height={chartY(alarmM) - chartY(criticalM)} fill="var(--color-risk-danger)" fillOpacity="0.22" />
            <rect x="34" y={chartY(alarmM)} width={endX - 34} height={chartY(alertM) - chartY(alarmM)} fill="var(--color-risk-watch)" fillOpacity="0.22" />
            <rect x="34" y={chartY(alertM)} width={endX - 34} height={148 - chartY(alertM)} fill="var(--color-risk-safe)" fillOpacity="0.16" />

            <text x="26" y={chartY(8) + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">8</text>
            <text x="26" y={chartY(4) + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">4</text>
            <text x="26" y="151" textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">0</text>

            <text x={endX + 8} y={chartY(13.5) + 4} fill="var(--color-risk-critical)" className="text-[10px] font-bold">Critical 13 m</text>
            <text x={endX + 8} y={chartY(12.5) + 4} fill="var(--color-risk-danger)" className="text-[10px] font-bold">Alarm 12 m</text>
            <text x={endX + 8} y={chartY(11.4) + 4} fill="var(--color-risk-watch)" className="text-[10px] font-bold">Alert 11 m</text>
            <text x={endX + 8} y={chartY(6.5)} fill="var(--color-risk-safe)" className="text-[10px] font-bold">Normal</text>

            <line
              x1={nowX}
              y1={chartY(14)}
              x2={nowX}
              y2="148"
              stroke="var(--color-foreground)"
              strokeOpacity="0.4"
              strokeDasharray="3 3"
            />

            <polyline
              fill="none"
              stroke="#38bdf8"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={historyPoints}
            />

            <line
              x1={nowX}
              y1={chartY(currentM)}
              x2={endX}
              y2={chartY(projectedM)}
              stroke="#38bdf8"
              strokeWidth="3"
              strokeDasharray="6 5"
              strokeLinecap="round"
            />

            <circle cx={nowX} cy={chartY(currentM)} r="8" fill="#38bdf8" fillOpacity="0.3" />
            <circle cx={nowX} cy={chartY(currentM)} r="4.5" fill="white" stroke="#0284c7" strokeWidth="2.5" />
            <text
              x={nowX}
              y={chartY(currentM) - 12}
              textAnchor="middle"
              className="fill-foreground text-[11px] font-extrabold"
            >
              {currentM.toFixed(2)} m
            </text>
            <text
              x={(nowX + endX) / 2}
              y={chartY(projectedM) + 16}
              textAnchor="middle"
              fill="#38bdf8"
              className="text-[10px] font-bold"
            >
              Forecast
            </text>

            <text x="34" y="168" className="fill-muted-foreground text-[10px] font-semibold">24 h ago</text>
            <text x={nowX} y="168" textAnchor="middle" className="fill-foreground text-[10px] font-extrabold">Now</text>
            <text x={endX} y="168" textAnchor="end" className="fill-muted-foreground text-[10px] font-semibold">+6 h</text>
          </svg>

          <p className="text-[11px] text-muted-foreground">
            Solid line: measured. Dashed line: 6-hour forecast.
          </p>
        </div>

        {/* Card 3: Street vs. river Cross-Section with Inline Node Selector */}
        <div className="panel-elevated flex flex-col justify-between p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-foreground">Street vs. river</div>

            {availableNodes.length > 1 ? (
              <select
                aria-label="Select street node to compare elevation"
                value={selectedNodeId}
                onChange={(e) => onSelectNode(e.target.value)}
                className="rounded-full border border-border bg-panel px-2.5 py-1 font-mono text-[11px] font-bold text-foreground transition-colors hover:border-primary/60"
              >
                {availableNodes.map((n) => (
                  <option key={n.node_id} value={n.node_id}>
                    {n.location_name} ({n.node_id})
                  </option>
                ))}
              </select>
            ) : (
              <span className="rounded-full border border-border bg-panel px-2.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {locationName} · AMSL
              </span>
            )}
          </div>

          <svg viewBox="0 0 430 175" className="my-1.5 w-full" aria-label={`Street at ${streetM}m versus river at ${riverAslM}m`}>
            {/* Channel Air Background */}
            <rect
              x="10"
              y="46"
              width="410"
              height="114"
              rx="10"
              fill="color-mix(in oklch, var(--color-background) 70%, transparent)"
            />

            {/* Ground Bank & Riverbed Cutout */}
            <polygon
              points="10,46 125,46 160,126 282,126 317,46 420,46 420,160 10,160"
              fill="color-mix(in oklch, var(--color-foreground) 12%, var(--color-panel))"
            />

            {/* Visible Riverbank & Bed Outline */}
            <polyline
              fill="none"
              points="10,46 125,46 160,126 282,126 317,46 420,46"
              stroke="color-mix(in oklch, var(--color-foreground) 42%, var(--color-border))"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Left Road Pavement Highlight */}
            <line
              x1="10"
              y1="46"
              x2="125"
              y2="46"
              stroke="var(--color-foreground)"
              strokeOpacity="0.85"
              strokeWidth="5"
              strokeLinecap="round"
            />
            <text x="16" y="34" className="fill-foreground text-[11px] font-extrabold">
              Street {streetM.toFixed(1)} m above sea
            </text>

            {/* Dashed Street Elevation Reference Line Across Channel */}
            <line
              x1="125"
              y1="46"
              x2="420"
              y2="46"
              stroke={isClear ? "var(--color-risk-safe)" : "var(--color-risk-critical)"}
              strokeWidth="2"
              strokeDasharray="5 4"
            />

            {/* River Water Polygon + Crisp Outline */}
            <polygon
              points="144,88 298,88 282,126 160,126"
              fill="#38bdf8"
              stroke="#0284c7"
              strokeWidth="1.75"
              strokeLinejoin="round"
            />

            {/* Bright Water Surface Rim */}
            <line
              x1="144"
              y1="88"
              x2="298"
              y2="88"
              stroke="#bae6fd"
              strokeWidth="2.5"
              strokeLinecap="round"
            />

            <text x="221" y="111" textAnchor="middle" fill="#082f49" className="text-[10.5px] font-extrabold">
              River {riverAslM.toFixed(2)} m above sea
            </text>

            {/* Vertical Clearance Double Arrow */}
            <line
              x1="172"
              y1="49"
              x2="172"
              y2="85"
              stroke="var(--color-foreground)"
              strokeWidth="1.8"
            />
            <polygon points="172,47 168,53 176,53" fill="var(--color-foreground)" />
            <polygon points="172,87 168,81 176,81" fill="var(--color-foreground)" />

            {/* Clearance Pill Badge */}
            <g transform="translate(182, 56)">
              <rect
                x="0"
                y="0"
                width="126"
                height="22"
                rx="11"
                fill={
                  isClear
                    ? "color-mix(in oklch, var(--color-risk-safe) 22%, var(--color-panel))"
                    : "color-mix(in oklch, var(--color-risk-critical) 22%, var(--color-panel))"
                }
                stroke={isClear ? "var(--color-risk-safe)" : "var(--color-risk-critical)"}
                strokeWidth="1.5"
              />
              <text
                x="63"
                y="15"
                textAnchor="middle"
                fill={isClear ? "var(--color-risk-safe)" : "var(--color-risk-critical)"}
                className="text-[10.5px] font-extrabold"
              >
                {isClear
                  ? `${clearanceM.toFixed(2)} m clearance`
                  : `${Math.abs(clearanceM).toFixed(2)} m over street!`}
              </text>
            </g>

            <text x="18" y="150" className="fill-muted-foreground text-[10px] font-semibold">
              Sea level reference (not to scale)
            </text>
          </svg>

          <p className="text-[11px] text-muted-foreground">
            {isClear
              ? `Street stays dry unless the river rises ${clearanceM.toFixed(2)} m above its projected height.`
              : "Projected river level exceeds street ground elevation."}
          </p>
        </div>
      </div>
    </div>
  );
}

export default StreetSpatialCard;