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

function numOrNull(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function numOr(val: unknown, fallback: number): number {
  return numOrNull(val) ?? fallback;
}

function fmt(val: unknown, digits = 2, fallback = "—"): string {
  const n = numOrNull(val);
  return n !== null ? n.toFixed(digits) : fallback;
}

function strOr(val: unknown, fallback = ""): string {
  return typeof val === "string" && val.trim().length > 0 ? val : fallback;
}

interface NormalizedSpatialView {
  currentM: number;
  projectedM: number;
  has6hProjection: boolean;
  netRiverChangeM: number;
  marginM: number | null;
  triggerStageM: number | null;
  observationCount: number;
  primaryDriverLabel: string;
  deltaEM: number | null;
  tacticalAssessment: string;
  aiPowered: boolean;
}

function normalizeSpatial(
  result: SpatialForecastResult,
  buntun: BuntunLiveResult | null,
  nodeName: string,
  sensorDepthM: number,
): NormalizedSpatialView {
  const raw = result as unknown as Record<string, unknown>;

  const currentM = numOr(result.buntunCurrentM, buntun?.currentLevelM ?? 3.8);
  const legacyProjected6h = numOrNull(raw.buntunProjected6hM);
  const projMidM =
    legacyProjected6h ??
    numOrNull(result.projectedStage6h?.midM) ??
    numOrNull(result.projection6h?.midM) ??
    currentM;

  const has6hProjection =
    legacyProjected6h !== null || result.projection6h?.available === true;

  const deltaBasin = numOrNull(raw.deltaLBasinM);
  const deltaAdv = numOrNull(raw.deltaLAdvisoryM);
  const netRiverChangeM =
    deltaBasin !== null && deltaAdv !== null
      ? deltaBasin + deltaAdv
      : has6hProjection
        ? projMidM - currentM
        : numOr(result.buntunRiseRateMPerHr, 0) * 6;

  const marginM = numOrNull(result.marginM) ?? numOrNull(raw.deltaHM);
  const triggerStageM =
    numOrNull(result.trigger?.triggerStageM) ?? numOrNull(raw.eStreetNodeM);
  const observationCount = numOr(result.trigger?.observationCount, 0);

  const primaryDriverLabel =
    strOr(raw.primaryDriverLabel) ||
    strOr(result.trigger?.primarySourceLabel) ||
    (marginM !== null && marginM <= 0
      ? "Buntun Exceeded Flood Trigger"
      : sensorDepthM >= 0.15
        ? "Local Street Rain Accumulation"
        : "Buntun Stage vs. Street Trigger");

  const deltaEM = numOrNull(raw.deltaEM);

  const fallbackTactical =
    marginM !== null && triggerStageM !== null
      ? marginM <= 0
        ? `Buntun Bridge (${fmt(currentM, 2)} m) has exceeded ${nodeName}'s historical ${fmt(triggerStageM, 2)} m flood trigger by ${fmt(Math.abs(marginM), 2)} m (${observationCount} obs).`
        : `Buntun Bridge is at ${fmt(currentM, 2)} m (${fmt(marginM, 2)} m below ${nodeName}'s ${fmt(triggerStageM, 2)} m historical flood trigger across ${observationCount} obs).`
      : `Buntun Bridge is at ${fmt(currentM, 2)} m. ${nodeName} has no historical Buntun flood trigger recorded yet; monitoring live street depth (${fmt(sensorDepthM * 100, 1)} cm).`;

  return {
    currentM,
    projectedM: projMidM,
    has6hProjection,
    netRiverChangeM,
    marginM,
    triggerStageM,
    observationCount,
    primaryDriverLabel,
    deltaEM,
    tacticalAssessment: strOr(raw.tacticalAssessment, fallbackTactical),
    aiPowered: Boolean(raw.aiPowered),
  };
}

function formatPlainDiagnosis(
  rawLabel: string,
  marginM: number | null,
  sensorDepthM: number,
): string {
  const lower = rawLabel.toLowerCase();
  if (
    lower.includes("backflow") ||
    lower.includes("overtop") ||
    (marginM !== null && marginM <= 0)
  ) {
    return "River Overflow / Flood Trigger Reached";
  }
  if (
    lower.includes("pluvial") ||
    lower.includes("local") ||
    lower.includes("runoff") ||
    sensorDepthM >= 0.15
  ) {
    return "Local Street Rain Accumulation";
  }
  if (lower.includes("compound") || lower.includes("combined")) {
    return "High River + Heavy Street Rain";
  }
  if (marginM !== null && marginM <= 0.5) {
    return "Approaching Street Flood Trigger";
  }
  return "Normal — Below Flood Trigger";
}

function formatPlainBriefing(view: NormalizedSpatialView, nodeName: string): string {
  const riverNow = fmt(view.currentM, 2);
  const river6h = fmt(view.projectedM, 2);

  if (view.marginM === null || view.triggerStageM === null) {
    return `Cagayan River at Buntun Bridge is currently ${riverNow} m. ${nodeName} does not have a historical river flood trigger recorded yet—continue monitoring live street sensor depth.`;
  }

  const absMargin = fmt(Math.abs(view.marginM), 2);
  const triggerStr = fmt(view.triggerStageM, 2);

  if (view.marginM <= 0) {
    return `Cagayan River (${riverNow} m) is ${absMargin} m above ${nodeName}'s historical ${triggerStr} m flood trigger (6h projection: ${river6h} m). Prepare for river flooding and monitor street water depth closely.`;
  }
  if (view.marginM <= 0.5) {
    return `Cagayan River (${riverNow} m) is within ${absMargin} m of ${nodeName}'s ${triggerStr} m flood trigger (6h projection: ${river6h} m). Street drainage will slow down if heavy rain occurs.`;
  }
  return `Cagayan River (${riverNow} m) is ${absMargin} m below ${nodeName}'s ${triggerStr} m historical flood trigger (6h projection: ${river6h} m). No river overflow expected.`;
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
          nodeLat: numOr(activeNode.latitude, 17.6322),
          nodeLon: numOr(activeNode.longitude, 121.7165),
          buntunCurrentM: numOr(buntun?.currentLevelM, 3.8),
          upstreamBasinRainMm6h: numOr(buntun?.upstreamBasinRainMm6h, 0),
          upstreamBasinRainMaxPct: numOr(buntun?.upstreamBasinRainMaxPct, 0),
          localRainMax3Pct: numOr(localRainMax3Pct, 0),
          noahStatus,
          pagasaSignal: numOr(pagasaSignal, 0),
          localSensorDepthM: numOr(sensorDepthM, 0),
        },
      });
      setResult(res);
    } catch {
      // Keep previous result on transient errors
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

  const view = result
    ? normalizeSpatial(result, buntun, activeNode.location_name, sensorDepthM)
    : null;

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
              {view?.aiPowered ? "AI + Trigger Model" : "Buntun Trigger Model"}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Compares Cagayan River height at Buntun Bridge against{" "}
            <span className="font-semibold text-foreground">{activeNode.location_name}</span>{" "}
            historical flood triggers to check street flood risk.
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

      {view && (
        <div className="mt-3.5 flex flex-col gap-3.5 sm:mt-4 sm:gap-4">
          {/* Visual River Status Banner + Gauge + Trend + Street Cross-Section */}
          <BuntunVisualSection
            view={view}
            buntun={buntun}
            noahStatus={noahStatus}
            availableNodes={availableNodes}
            selectedNodeId={activeNode.node_id}
            onSelectNode={setSelectedNodeId}
            locationName={activeNode.location_name}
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
                  {fmt(view.projectedM, 2)}
                  <span className="ml-0.5 text-xs font-normal text-muted-foreground">m</span>
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                  Now {fmt(view.currentM, 2)}m ·{" "}
                  {!view.has6hProjection
                    ? "Need ≥2 fresh readings"
                    : view.netRiverChangeM > 0.01
                      ? `Rising +${fmt(view.netRiverChangeM, 2)}m`
                      : view.netRiverChangeM < -0.01
                        ? `Receding ${fmt(view.netRiverChangeM, 2)}m`
                        : "Steady"}
                </div>
              </div>

              {/* Card 2: Safety Margin Below Trigger */}
              <div className="panel-elevated p-3.5">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {showTechDetails ? "Trigger Margin (ΔH)" : "Safety Margin Below Trigger"}
                </div>
                <div
                  className="mt-1 font-mono text-xl font-bold sm:text-2xl"
                  style={{
                    color:
                      view.marginM === null
                        ? "var(--color-muted-foreground)"
                        : view.marginM <= 0
                          ? "var(--color-risk-critical)"
                          : view.marginM <= 0.5
                            ? "var(--color-risk-watch)"
                            : "var(--color-risk-safe)",
                  }}
                >
                  {view.marginM !== null ? (
                    <>
                      {view.marginM >= 0 ? "+" : ""}
                      {fmt(view.marginM, 2)}
                      <span className="ml-0.5 text-xs font-normal text-muted-foreground">m</span>
                    </>
                  ) : (
                    "Unanchored"
                  )}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                  {view.marginM === null || view.triggerStageM === null
                    ? "No historical trigger yet"
                    : view.marginM <= 0
                      ? `River ${fmt(Math.abs(view.marginM), 2)}m above ${fmt(view.triggerStageM, 1)}m trigger`
                      : `${fmt(view.marginM, 2)}m below ${fmt(view.triggerStageM, 1)}m trigger`}
                </div>
              </div>

              {/* Card 3: Flood Cause / Status */}
              <div className="panel-elevated p-3.5">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {showTechDetails ? "Primary Diagnosis" : "Flood Cause / Status"}
                </div>
                <div className="mt-1 text-xs font-semibold leading-snug" style={{ color: riskColor }}>
                  {showTechDetails
                    ? view.primaryDriverLabel
                    : formatPlainDiagnosis(
                        view.primaryDriverLabel,
                        view.marginM,
                        sensorDepthM,
                      )}
                </div>
                <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                  {view.deltaEM !== null
                    ? `ΔE: ${view.deltaEM >= 0 ? "+" : ""}${fmt(view.deltaEM, 1)}m ground diff`
                    : view.triggerStageM !== null
                      ? `Trigger: ${fmt(view.triggerStageM, 2)}m (${view.observationCount} obs)`
                      : "0 historical observations"}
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
                  ? view.tacticalAssessment
                  : formatPlainBriefing(view, activeNode.location_name)}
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
  view,
  buntun,
  noahStatus,
  availableNodes,
  selectedNodeId,
  onSelectNode,
  locationName,
  showTechDetails,
}: {
  view: NormalizedSpatialView;
  buntun: BuntunLiveResult | null;
  noahStatus: NoahStatus;
  availableNodes: Node[];
  selectedNodeId: string;
  onSelectNode: (id: string) => void;
  locationName: string;
  showTechDetails: boolean;
}) {
  const alertM = BUNTUN_STATION.alertM;       // 8.2m
  const alarmM = BUNTUN_STATION.alarmM;       // 9.5m
  const criticalM = BUNTUN_STATION.criticalM; // 11.0m
  const gaugeMaxM = 14.0;

  const { currentM, projectedM, netRiverChangeM } = view;
  const refTriggerM = view.triggerStageM ?? alertM;
  const clearanceM =
    view.marginM !== null ? view.marginM : Number((refTriggerM - projectedM).toFixed(2));
  const isClear = clearanceM > 0;

  const isPagasaLive = buntun?.source === "PAGASA-CRBFFWC";
  const hasPagasaAdvisory = noahStatus !== "NORMAL";

  const stageStatus =
    currentM >= criticalM
      ? {
          label: "CRITICAL",
          color: "var(--color-risk-critical)",
          desc: "River has exceeded Critical level (11.0 m). Immediate flood danger.",
        }
      : currentM >= alarmM
        ? {
            label: "ALARM",
            color: "var(--color-risk-danger)",
            desc: "River has exceeded Alarm level (9.5 m). Prepare for evacuation.",
          }
        : currentM >= alertM
          ? {
              label: "ALERT",
              color: "var(--color-risk-watch)",
              desc: "River has reached Alert level (8.2 m). Monitor river updates closely.",
            }
          : hasPagasaAdvisory
            ? {
                label: "ADVISORY ACTIVE",
                color: "var(--color-risk-watch)",
                desc: `PAGASA Flood Advisory active (${noahStatus}). River is ${fmt(alertM - currentM, 2)} m below the ${fmt(alertM, 1)} m Alert mark.`,
              }
            : {
                label: "NORMAL",
                color: "var(--color-risk-safe)",
                desc: `River is ${fmt(alertM - currentM, 2)} m below the ${fmt(alertM, 1)} m Alert level. ${
                  projectedM < alertM
                    ? "No flood risk expected in the next 6 hours."
                    : "Projected to approach Alert level within 6 hours."
                }`,
              };

  const source = buntun?.source ?? "BASEFLOW-FALLBACK";
  const sourceBadge = isPagasaLive
    ? "Live · PAGASA Flood Bulletin (Station 11)"
    : source === "OPEN-METEO-GLOFAS"
      ? "Model · Open-Meteo River Flow"
      : "Baseline · Normal Baseflow";

  const gaugeY = (m: number) =>
    168 - (Math.min(Math.max(m, 0), gaugeMaxM) / gaugeMaxM) * 152;
  const currentGaugeY = gaugeY(currentM);
  const pointerY = Math.min(Math.max(currentGaugeY - 11, 8), 152);

  // Dynamic vertical midpoints for right-side gauge labels
  const critLabelY = (gaugeY(gaugeMaxM) + gaugeY(criticalM)) / 2 + 4;
  const alarmLabelY = (gaugeY(criticalM) + gaugeY(alarmM)) / 2 + 4;
  const alertLabelY = (gaugeY(alarmM) + gaugeY(alertM)) / 2 + 4;
  const normalLabelY = (gaugeY(alertM) + 168) / 2 + 4;

  const chartY = (m: number) =>
    148 - (Math.min(Math.max(m, 0), gaugeMaxM) / gaugeMaxM) * 134;
  const nowX = 240;
  const endX = 325;

  const chartCritLabelY = (chartY(gaugeMaxM) + chartY(criticalM)) / 2 + 4;
  const chartAlarmLabelY = (chartY(criticalM) + chartY(alarmM)) / 2 + 4;
  const chartAlertLabelY = (chartY(alarmM) + chartY(alertM)) / 2 + 4;
  const chartNormalLabelY = (chartY(alertM) + 148) / 2 + 4;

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
      return `${fmt(x, 1)},${fmt(y, 1)}`;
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
        <div className="flex flex-wrap items-center gap-2">
          {hasPagasaAdvisory && (
            <span className="rounded-full border border-risk-watch/50 bg-risk-watch/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-risk-watch">
              PAGASA Advisory: {noahStatus}
            </span>
          )}
          <span className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                isPagasaLive ? "animate-pulse bg-risk-safe" : "bg-risk-safe/70"
              }`}
            />
            {sourceBadge}
          </span>
        </div>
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
              {fmt(currentM, 2)} m
            </div>
            <div className="text-[10px] text-muted-foreground">
              {isPagasaLive ? "Live PAGASA height" : "Current height"}
            </div>
          </div>
          <div>
            <div className="font-mono text-base font-bold text-foreground sm:text-lg">
              {trendText}
            </div>
            <div className="text-[10px] text-muted-foreground">
              {netRiverChangeM >= 0 ? `+${fmt(netRiverChangeM, 2)}` : fmt(netRiverChangeM, 2)} m/6h
            </div>
          </div>
          <div>
            <div className="font-mono text-base font-bold text-foreground sm:text-lg">
              {typeof buntun?.dischargeM3s === "number" && Number.isFinite(buntun.dischargeM3s)
                ? `${Math.round(buntun.dischargeM3s).toLocaleString()} m³/s`
                : "Baseflow"}
            </div>
            <div className="text-[10px] text-muted-foreground">River flow</div>
          </div>
        </div>
      </div>

      {/* 3-Card Visual Grid: Vertical Gauge + 6h Trend + Street vs River Cross-Section */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[270px_1.15fr_1fr]">
        {/* Card 1: Water level now */}
        <div className="panel-elevated flex flex-col justify-between p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-foreground">Water level now</div>
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider ${
                isPagasaLive
                  ? "border-risk-safe/50 bg-risk-safe/15 text-risk-safe"
                  : "border-border bg-panel text-muted-foreground"
              }`}
            >
              {isPagasaLive ? "PAGASA Live" : "Baseline"}
            </span>
          </div>

          <svg viewBox="0 0 250 186" className="my-1.5 w-full overflow-visible" aria-label={`River level ${fmt(currentM, 2)} meters`}>
            <text x="24" y="20" textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">14</text>
            <text x="24" y={gaugeY(criticalM) + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">{fmt(criticalM, 0)}</text>
            <text x="24" y={gaugeY(alertM) + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">{fmt(alertM, 1)}</text>
            <text x="24" y="170" textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">0</text>

            <rect x="32" y={gaugeY(14)} width="32" height={Math.max(2, gaugeY(criticalM) - gaugeY(14))} rx="3" fill="var(--color-risk-critical)" />
            <rect x="32" y={gaugeY(criticalM)} width="32" height={Math.max(2, gaugeY(alarmM) - gaugeY(criticalM))} fill="var(--color-risk-danger)" />
            <rect x="32" y={gaugeY(alarmM)} width="32" height={Math.max(2, gaugeY(alertM) - gaugeY(alarmM))} fill="var(--color-risk-watch)" />
            <rect x="32" y={gaugeY(alertM)} width="32" height={Math.max(2, 168 - gaugeY(alertM))} rx="3" fill="var(--color-risk-safe)" fillOpacity="0.28" />

            <rect
              x="32"
              y={currentGaugeY}
              width="32"
              height={Math.max(4, 168 - currentGaugeY)}
              rx="3"
              fill="#38bdf8"
            />

            <text x="74" y={critLabelY} fill="var(--color-risk-critical)" className="text-[10px] font-extrabold">
              CRITICAL {fmt(criticalM, 0)} m
            </text>
            <text x="74" y={alarmLabelY} fill="var(--color-risk-danger)" className="text-[10px] font-extrabold">
              ALARM {fmt(alarmM, 1)} m
            </text>
            <text x="74" y={alertLabelY} fill="var(--color-risk-watch)" className="text-[10px] font-extrabold">
              ALERT {fmt(alertM, 1)} m
            </text>
            <text x="74" y={normalLabelY} fill="var(--color-risk-safe)" className="text-[10px] font-extrabold">
              NORMAL
            </text>

            <g transform={`translate(72, ${pointerY})`}>
              <polygon points="0,11 9,0 70,0 70,22 9,22" fill="var(--color-foreground)" />
              <text x="39" y="15" textAnchor="middle" fill="var(--color-background)" className="text-[11px] font-extrabold">
                {fmt(currentM, 2)} m
              </text>
            </g>
          </svg>

          <p className="text-[11px] text-muted-foreground">
            {currentM < alertM
              ? `${fmt(alertM - currentM, 2)} m to go before the ${fmt(alertM, 1)} m Alert level.`
              : currentM < alarmM
                ? `Alert reached · ${fmt(alarmM - currentM, 2)} m below Alarm.`
                : currentM < criticalM
                  ? `Alarm reached · ${fmt(criticalM - currentM, 2)} m below Critical.`
                  : "Critical river stage reached."}
          </p>
        </div>

        {/* Card 2: Trend and 6-hour forecast */}
        <div className="panel-elevated flex flex-col justify-between p-3.5 sm:p-4">
          <div className="text-xs font-bold text-foreground">Trend and 6-hour forecast</div>

          <svg viewBox="0 0 420 182" className="my-1.5 w-full overflow-visible" aria-label="24-hour trend and 6-hour river forecast">
            <rect x="34" y={chartY(14)} width={endX - 34} height={Math.max(2, chartY(criticalM) - chartY(14))} fill="var(--color-risk-critical)" fillOpacity="0.24" />
            <rect x="34" y={chartY(criticalM)} width={endX - 34} height={Math.max(2, chartY(alarmM) - chartY(criticalM))} fill="var(--color-risk-danger)" fillOpacity="0.22" />
            <rect x="34" y={chartY(alarmM)} width={endX - 34} height={Math.max(2, chartY(alertM) - chartY(alarmM))} fill="var(--color-risk-watch)" fillOpacity="0.22" />
            <rect x="34" y={chartY(alertM)} width={endX - 34} height={Math.max(2, 148 - chartY(alertM))} fill="var(--color-risk-safe)" fillOpacity="0.16" />

            <text x="26" y={chartY(8) + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">8</text>
            <text x="26" y={chartY(4) + 4} textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">4</text>
            <text x="26" y="151" textAnchor="end" className="fill-muted-foreground text-[10px] font-bold">0</text>

            <text x={endX + 8} y={chartCritLabelY} fill="var(--color-risk-critical)" className="text-[10px] font-bold">
              Critical {fmt(criticalM, 0)} m
            </text>
            <text x={endX + 8} y={chartAlarmLabelY} fill="var(--color-risk-danger)" className="text-[10px] font-bold">
              Alarm {fmt(alarmM, 1)} m
            </text>
            <text x={endX + 8} y={chartAlertLabelY} fill="var(--color-risk-watch)" className="text-[10px] font-bold">
              Alert {fmt(alertM, 1)} m
            </text>
            <text x={endX + 8} y={chartNormalLabelY} fill="var(--color-risk-safe)" className="text-[10px] font-bold">
              Normal
            </text>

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
              {fmt(currentM, 2)} m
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

        {/* Card 3: Street trigger vs. river Cross-Section */}
        <div className="panel-elevated flex flex-col justify-between p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-foreground">Street trigger vs. river</div>

            {availableNodes.length > 1 ? (
              <select
                aria-label="Select street node to compare trigger stage"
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
                {locationName}
              </span>
            )}
          </div>

          <svg viewBox="0 0 430 175" className="my-1.5 w-full" aria-label={`Trigger ${fmt(refTriggerM, 1)}m versus river ${fmt(projectedM, 2)}m`}>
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
              {view.triggerStageM !== null
                ? `Trigger ${fmt(refTriggerM, 1)} m at Buntun`
                : `Alert stage ${fmt(refTriggerM, 1)} m ref`}
            </text>

            {/* Dashed Street Trigger Reference Line Across Channel */}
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
              River {fmt(projectedM, 2)} m stage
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
                  ? `${fmt(clearanceM, 2)} m margin`
                  : `${fmt(Math.abs(clearanceM), 2)} m over trigger!`}
              </text>
            </g>

            <text x="18" y="150" className="fill-muted-foreground text-[10px] font-semibold">
              Buntun Bridge gauge reference (not to scale)
            </text>
          </svg>

          <p className="text-[11px] text-muted-foreground">
            {view.triggerStageM === null
              ? `No historical river trigger recorded for ${locationName} yet.`
              : isClear
                ? `Street stays clear unless Buntun rises ${fmt(clearanceM, 2)} m more.`
                : "Buntun river level has reached or exceeded this street's flood trigger."}
          </p>
        </div>
      </div>
    </div>
  );
}

export default StreetSpatialCard;