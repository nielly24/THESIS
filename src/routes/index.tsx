import { createFileRoute, ClientOnly } from "@tanstack/react-router";
import { useEffect, useRef, useState, lazy, Suspense } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AppShell } from "@/components/AppShell";
import { HydroBuddy, type BuddyLevel } from "@/components/HydroBuddy";
import { NodePanel } from "@/components/NodePanel";
import { useNodeStatuses } from "@/hooks/useNodeStatuses";
import { hasRealTelemetry } from "@/lib/api";
import { getBuntunStatus } from "@/lib/buntun.functions";
import type { FloodOutlook1to2Days } from "@/lib/buntunForecast";
import { getPagasaFloodAdvisory } from "@/lib/pagasaAdvisory.functions";
import { getPagasaSignal } from "@/lib/pagasa.functions";
import { riskColor, riskLabel } from "@/lib/risk";
import {
  evaluateStreetNodeSpatial,
  recordAutoSensorObservation,
  type SpatialForecastResult,
} from "@/lib/spatial.functions";
import {
  computeThreatIndex,
  fetchOpenMeteoRain,
  type NoahStatus,
  type ThreatBreakdown,
} from "@/lib/threat";
import type { RiskLevel, TelemetryPoint } from "@/lib/types";
import { getUpstreamFloodOutlook } from "@/lib/upstreamRain.functions";

const FloodMap = lazy(() =>
  import("@/components/FloodMap").then((m) => ({ default: m.FloodMap })),
);

export const Route = createFileRoute("/")({
  ssr: false,
  component: () => (
    <div className="flex min-h-screen flex-col overflow-x-hidden">
      <AppShell />
      <DashboardPage />
    </div>
  ),
});

function fmtNum(val: unknown, digits = 1, fallback = "—"): string {
  return typeof val === "number" && Number.isFinite(val)
    ? val.toFixed(digits)
    : fallback;
}

function computeRiseRateCmPerMin(
  logs: Array<
    Partial<TelemetryPoint> & {
      water_depth_cm?: number | null;
      recorded_at?: string | null;
    }
  >,
): number {
  if (!logs || logs.length < 2) return 0;

  const valid = logs
    .map((l) => {
      const depth =
        typeof l.waterLevelCm === "number"
          ? l.waterLevelCm
          : typeof l.water_depth_cm === "number"
            ? l.water_depth_cm
            : null;
      const rawTs =
        typeof l.timestamp === "string"
          ? l.timestamp
          : typeof l.recorded_at === "string"
            ? l.recorded_at
            : null;
      return {
        depthCm: depth,
        ms: rawTs ? Date.parse(rawTs) : Number.NaN,
      };
    })
    .filter(
      (item): item is { depthCm: number; ms: number } =>
        item.depthCm !== null && !Number.isNaN(item.ms),
    )
    .sort((a, b) => b.ms - a.ms);

  if (valid.length < 2) return 0;
  const elapsedMin = (valid[0].ms - valid[1].ms) / 60_000;
  if (elapsedMin <= 0 || elapsedMin > 30) return 0;

  const rate = (valid[0].depthCm - valid[1].depthCm) / elapsedMin;
  return Number.isFinite(rate) && rate > 0 ? Number(rate.toFixed(2)) : 0;
}

function scoreToRiskLevel(total: number, currentCm: number): RiskLevel {
  if (total >= 100) return "critical";
  if (total > 70) return "danger";
  if (total > 30 || currentCm >= 15) return "warn";
  if (total > 15) return "watch";
  return "safe";
}

function nodeBarangayName(nodeId: string): string {
  const prefix = nodeId.split("-")[0]?.trim();
  if (prefix && /^[a-zA-Z]+$/.test(prefix)) {
    return prefix.charAt(0).toUpperCase() + prefix.slice(1).toLowerCase();
  }
  return "Linao";
}

function formatBarangayScope(
  statuses: Array<{ node: { node_id: string } }>,
): string {
  const names = new Set(statuses.map((s) => nodeBarangayName(s.node.node_id)));
  if (names.size === 1) {
    const [brgy] = [...names];
    return `Barangay ${brgy}, Tuguegarao`;
  }
  if (names.size > 1) {
    return `Brgy. ${[...names].join(" & ")}, Tuguegarao`;
  }
  return "Barangay Linao, Tuguegarao";
}

function DashboardPage() {
  const getBuntunFn = useServerFn(getBuntunStatus);
  const getPagasaAdvisoryFn = useServerFn(getPagasaFloodAdvisory);
  const getPagasaFn = useServerFn(getPagasaSignal);
  const getUpstreamOutlookFn = useServerFn(getUpstreamFloodOutlook);
  const evaluateSpatialFn = useServerFn(evaluateStreetNodeSpatial);
  const recordAutoObsFn = useServerFn(recordAutoSensorObservation);

  const { statuses, telemetryByNode, isLoading } = useNodeStatuses();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [spatialByNode, setSpatialByNode] = useState<Record<string, SpatialForecastResult>>({});
  const [outlook1to2d, setOutlook1to2d] = useState<FloodOutlook1to2Days | null>(null);
  const prevDepthCmRef = useRef<Record<string, number>>({});

  const [buntunCurrentM, setBuntunCurrentM] = useState<number | undefined>(undefined);
  const [rainMaxPct, setRainMaxPct] = useState<number>(0);
  const [pagasaAdvisoryStatus, setPagasaAdvisoryStatus] = useState<NoahStatus>("NORMAL");
  const [pagasaSignal, setPagasaSignal] = useState<number>(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  const breakdownByNode: Record<string, ThreatBreakdown> = {};
  const calibratedStatuses = statuses.map((s) => {
    const hasLive = hasRealTelemetry(s.node.node_id);
    const rawCm =
      typeof s.waterLevelCm === "number" && Number.isFinite(s.waterLevelCm)
        ? s.waterLevelCm
        : 0;
    const currentCm = hasLive ? rawCm : 0;
    const peakCm = currentCm;
    const riseRateCmPerMin = hasLive
      ? computeRiseRateCmPerMin(telemetryByNode[s.node.node_id] ?? [])
      : 0;

    const breakdown = computeThreatIndex({
      rainMaxPct,
      noah: pagasaAdvisoryStatus,
      pagasaSignal,
      depthM: currentCm / 100,
      riseRateCmPerMin,
    });
    breakdownByNode[s.node.node_id] = breakdown;

    const liveRisk: RiskLevel = !hasLive
      ? "safe"
      : scoreToRiskLevel(breakdown.total, currentCm);

    return {
      ...s,
      waterLevelCm: currentCm,
      peakForecastCm: peakCm,
      risk: liveRisk,
      forecastRisk: liveRisk,
    };
  });

  // Rank all nodes: highest threat score -> deepest live water -> smallest margin below trigger
  const rankedStatuses = [...calibratedStatuses].sort((a, b) => {
    const scoreA = breakdownByNode[a.node.node_id]?.total ?? 0;
    const scoreB = breakdownByNode[b.node.node_id]?.total ?? 0;
    if (scoreB !== scoreA) return scoreB - scoreA;

    if (b.waterLevelCm !== a.waterLevelCm) return b.waterLevelCm - a.waterLevelCm;

    const ma = spatialByNode[a.node.node_id]?.marginM ?? Infinity;
    const mb = spatialByNode[b.node.node_id]?.marginM ?? Infinity;
    return ma - mb;
  });

  const nodeIdsKey = statuses.map((s) => s.node.node_id).join(",");

  useEffect(() => {
    if (!calibratedStatuses.length) return;
    let cancelled = false;

    async function syncSpatial() {
      try {
        const [buntun, rain, advisoryLive, pagasaLive, upstreamOutlook] = await Promise.all([
          getBuntunFn().catch(() => null),
          fetchOpenMeteoRain().catch(() => null),
          getPagasaAdvisoryFn().catch(() => null),
          getPagasaFn().catch(() => null),
          getUpstreamOutlookFn().catch(() => null),
        ]);

        if (cancelled) return;

        const currentRiverM =
          typeof buntun?.currentLevelM === "number" && Number.isFinite(buntun.currentLevelM)
            ? buntun.currentLevelM
            : 3.8;
        const currentRainPct =
          typeof rain?.maxNext3 === "number" && Number.isFinite(rain.maxNext3)
            ? rain.maxNext3
            : 0;
        const currentAdvisory: NoahStatus = advisoryLive?.ok ? advisoryLive.status : "NORMAL";
        const currentSignal = pagasaLive?.ok ? pagasaLive.signal : 0;

        setBuntunCurrentM(currentRiverM);
        setRainMaxPct(currentRainPct);
        setPagasaAdvisoryStatus(currentAdvisory);
        setPagasaSignal(currentSignal);
        if (upstreamOutlook) setOutlook1to2d(upstreamOutlook);

        const entries = await Promise.all(
          calibratedStatuses.map(async (s) => {
            const safeLat =
              typeof s.node.latitude === "number" && Number.isFinite(s.node.latitude)
                ? s.node.latitude
                : Number(s.node.latitude) || 17.6322;
            const safeLon =
              typeof s.node.longitude === "number" && Number.isFinite(s.node.longitude)
                ? s.node.longitude
                : Number(s.node.longitude) || 121.7165;

            const res = await evaluateSpatialFn({
              data: {
                nodeId: s.node.node_id,
                nodeName: s.node.location_name,
                nodeLat: safeLat,
                nodeLon: safeLon,
                buntunCurrentM: currentRiverM,
                buntunObservedAt: buntun?.observedAt,
                upstreamBasinRainMm6h: buntun?.upstreamBasinRainMm6h ?? 0,
                upstreamBasinRainMaxPct: buntun?.upstreamBasinRainMaxPct ?? 0,
                localRainMax3Pct: currentRainPct,
                noahStatus: currentAdvisory,
                pagasaSignal: currentSignal,
                localSensorDepthM: s.waterLevelCm / 100,
                outlook1to2d: upstreamOutlook,
              },
            }).catch(() => null);
            return res ? ([s.node.node_id, res] as const) : null;
          }),
        );

        if (!cancelled) {
          const validEntries = entries.filter(
            (e): e is readonly [string, SpatialForecastResult] => e !== null,
          );
          const nextSpatial = Object.fromEntries(validEntries);
          if (validEntries.length > 0) {
            setSpatialByNode(nextSpatial);
          }

          // Auto-propose a pending trigger observation on dry-to-wet water onset
          for (const s of calibratedStatuses) {
            const prevCm = prevDepthCmRef.current[s.node.node_id] ?? 0;
            const currentCm = s.waterLevelCm;
            prevDepthCmRef.current[s.node.node_id] = currentCm;

            if (prevCm < 5.0 && currentCm >= 5.0) {
              recordAutoObsFn({
                data: {
                  nodeId: s.node.node_id,
                  nodeName: s.node.location_name,
                  buntunCurrentM: currentRiverM,
                  buntunRiseRateMPerHr: nextSpatial[s.node.node_id]?.buntunRiseRateMPerHr ?? 0,
                  sensorDepthCm: currentCm,
                },
              }).catch(() => null);
            }
          }
        }
      } catch {
        // Ignore transient network errors
      }
    }

    syncSpatial();
    return () => {
      cancelled = true;
    };
  }, [
    nodeIdsKey,
    getBuntunFn,
    getPagasaAdvisoryFn,
    getPagasaFn,
    getUpstreamOutlookFn,
    evaluateSpatialFn,
    recordAutoObsFn,
  ]);

  const selected = rankedStatuses.find((s) => s.node.node_id === selectedId) ?? null;
  const critical = rankedStatuses.filter(
    (s) => s.forecastRisk === "critical" || s.forecastRisk === "danger",
  );
  const barangayScope = formatBarangayScope(rankedStatuses);
  const highestRiskNode = rankedStatuses[0] ?? null;

  const tightestFleetSpatial = rankedStatuses.reduce<SpatialForecastResult | undefined>(
    (tightest, s) => {
      const sp = spatialByNode[s.node.node_id];
      if (!sp || typeof sp.marginM !== "number") return tightest;
      if (!tightest || typeof tightest.marginM !== "number" || sp.marginM < tightest.marginM) {
        return sp;
      }
      return tightest;
    },
    undefined,
  );

  const spatialToBuddyRisk = (sp?: SpatialForecastResult): RiskLevel => {
    if (!sp) return "safe";
    if (sp.streetRiskLevel === "CRITICAL") return "critical";
    if (sp.streetRiskLevel === "WARNING") return "warn";
    return "safe";
  };

  const rank: Record<RiskLevel, number> = {
    safe: 0,
    watch: 1,
    warn: 2,
    danger: 3,
    critical: 4,
  };

  const targetNode = selected ?? highestRiskNode;
  const targetSpatial = targetNode ? spatialByNode[targetNode.node.node_id] : undefined;
  const targetBreakdown = targetNode ? breakdownByNode[targetNode.node.node_id] : undefined;
  const activeSpatial = selected ? targetSpatial : tightestFleetSpatial;
  const displaySpatial = activeSpatial ?? Object.values(spatialByNode)[0];

  const buddyLevel: BuddyLevel = (() => {
    if (!rankedStatuses.length || !targetNode) return "nodata";
    const sensorRisk = targetNode.risk;
    const spatialRisk = spatialToBuddyRisk(targetSpatial);
    return rank[spatialRisk] > rank[sensorRisk] ? spatialRisk : sensorRisk;
  })();

  const buddyPlace = selected
    ? `${selected.node.location_name}, Brgy. ${nodeBarangayName(selected.node.node_id)}`
    : barangayScope;

  const buddyOverrideReason = (() => {
    if (!targetBreakdown?.overrideReason || !targetNode) return null;
    return selected
      ? targetBreakdown.overrideReason
      : `${targetNode.node.location_name}: ${targetBreakdown.overrideReason}`;
  })();

  const buddyDetail = (() => {
    if (!rankedStatuses.length) return undefined;

    if (selected) {
      if (targetBreakdown?.overrideReason) {
        return `Sensor override active (${targetBreakdown.overrideReason}) at ${selected.node.location_name}.`;
      }
      const streetWaterCm =
        typeof selected.waterLevelCm === "number" && Number.isFinite(selected.waterLevelCm)
          ? selected.waterLevelCm
          : 0;
      const waterNote =
        streetWaterCm > 0
          ? `Street sensor reads ${fmtNum(streetWaterCm, 1)} cm.`
          : "Road surface is dry (0.0 cm).";

      if (
        !targetSpatial ||
        typeof targetSpatial.marginM !== "number" ||
        typeof targetSpatial.trigger?.triggerStageM !== "number"
      ) {
        return `${selected.node.location_name} has no historical Buntun flood trigger recorded yet. ${waterNote}`;
      }

      const { marginM, trigger, buntunCurrentM: riverM } = targetSpatial;
      if (marginM >= 0) {
        return `Buntun is ${fmtNum(riverM, 2)} m — still ${fmtNum(marginM, 2)} m below ${selected.node.location_name}'s ${fmtNum(trigger.triggerStageM, 2)} m trigger (${trigger.observationCount ?? 0} obs). ${waterNote}`;
      }
      return `Buntun (${fmtNum(riverM, 2)} m) exceeded ${selected.node.location_name}'s ${fmtNum(trigger.triggerStageM, 2)} m flood trigger by ${fmtNum(Math.abs(marginM), 2)} m! ${waterNote}`;
    }

    const riverNote =
      typeof buntunCurrentM === "number" && Number.isFinite(buntunCurrentM)
        ? `Cagayan River at Buntun Bridge is at ${fmtNum(buntunCurrentM, 2)} m.`
        : "";
    if (buddyOverrideReason) {
      return `Sensor override active (${buddyOverrideReason}). Tap the affected node below for street details.`;
    }
    const floodedCount = rankedStatuses.filter((s) => (s.waterLevelCm ?? 0) > 0).length;
    if (floodedCount === 0) {
      return `Monitoring ${rankedStatuses.length} active street nodes in ${barangayScope}. ${riverNote} All monitored roads are dry.`;
    }
    return `${floodedCount} of ${rankedStatuses.length} monitored streets in ${barangayScope} reporting water buildup. ${riverNote}`;
  })();

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3.5 px-3.5 py-4 sm:gap-4 sm:px-6 sm:py-5">
      {/* 1. MOST IMPORTANT: Live AI Mascot Status & Dialect Briefing */}
      <HydroBuddy
        level={buddyLevel}
        place={buddyPlace}
        detail={buddyDetail}
        threatScore={targetBreakdown?.total}
        overrideReason={buddyOverrideReason}
        depthM={targetNode ? (targetNode.waterLevelCm ?? 0) / 100 : 0}
        rainMaxPct={rainMaxPct}
        buntunCurrentM={buntunCurrentM}
        marginM={activeSpatial?.marginM ?? null}
        triggerStageM={activeSpatial?.trigger?.triggerStageM ?? null}
        triggerConfidence={activeSpatial?.trigger?.confidence}
        observationCount={activeSpatial?.trigger?.observationCount}
        hoursToTrigger={activeSpatial?.hoursToTrigger ?? null}
        activeNodeName={selected ? selected.node.location_name : null}
      />

      {/* 2. THREE-HORIZON FORECAST STRIP: Now | Next 6 Hours | Next 1-2 Days */}
      <div className="grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-3">
        {/* Horizon 1: Now (Ground Truth) */}
        <div className="panel p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
              1. Now · Live Street Sensor
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">Ground truth</span>
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold tracking-tight">
            {targetNode ? `${fmtNum(targetNode.waterLevelCm, 1)} cm` : "—"}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {targetNode
              ? `${targetNode.node.location_name} (${(targetNode.waterLevelCm ?? 0) > 0 ? "water detected" : "road dry"})`
              : "Waiting for street node telemetry"}
          </p>
        </div>

        {/* Horizon 2: Next 6 Hours (Straight-line projection from fresh Buntun readings) */}
        <div className="panel p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              2. Next 6 Hours · Buntun Stage
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              Projected from recent readings
            </span>
          </div>
          {displaySpatial?.projection6h?.available &&
          typeof displaySpatial.projection6h.lowM === "number" &&
          typeof displaySpatial.projection6h.highM === "number" ? (
            <>
              <div className="mt-1.5 font-mono text-xl font-bold tracking-tight">
                {fmtNum(displaySpatial.projection6h.lowM, 2)} –{" "}
                {fmtNum(displaySpatial.projection6h.highM, 2)} m
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                Rate {(displaySpatial.projection6h.riseRateMPerHr ?? 0) >= 0 ? "+" : ""}
                {fmtNum(displaySpatial.projection6h.riseRateMPerHr, 2)} m/hr
                {displaySpatial.projection6h.rateAccelerating
                  ? " · Rate changing rapidly"
                  : ` · ${displaySpatial.projection6h.sampleCount ?? 0} fresh readings`}
              </p>
            </>
          ) : (
            <>
              <div className="mt-1.5 text-sm font-semibold text-muted-foreground">
                Not enough recent readings
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                Needs ≥ 2 Buntun readings with newest &lt; 3h old
              </p>
            </>
          )}
        </div>

        {/* Horizon 3: Next 1-2 Days (Trained Upstream Rain Model) */}
        <div className="panel p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              3. Next 1–2 Days · Flood Outlook
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {outlook1to2d?.featureSetUsed === "with_fwd24"
                ? "Past 7d + 24h forecast"
                : "Past 7d basin rain"}
            </span>
          </div>
          {outlook1to2d ? (
            <>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span
                  className="font-mono text-xl font-bold tracking-tight"
                  style={{
                    color:
                      outlook1to2d.tier === "warning"
                        ? "var(--color-risk-critical)"
                        : outlook1to2d.tier === "watch"
                          ? "var(--color-risk-warn)"
                          : "var(--color-risk-safe)",
                  }}
                >
                  {outlook1to2d.percent ?? 0}%
                </span>
                <span className="text-xs font-semibold uppercase">
                  {outlook1to2d.tier ?? "low"}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                P(Buntun ≥ {fmtNum(outlook1to2d.floodStageThresholdM, 0, "10")}m) · 48h upstream rain:{" "}
                {fmtNum(outlook1to2d.rainTotalsMm?.r48, 1, "0")} mm
              </p>
            </>
          ) : (
            <div className="mt-1.5 text-sm text-muted-foreground">Syncing basin rain…</div>
          )}
        </div>
      </div>

      {/* 3. ONE-TAP STREET SELECTOR BAR */}
      {rankedStatuses.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className={`shrink-0 rounded-full border px-3 py-1.5 font-mono text-xs transition-colors ${
              selectedId === null
                ? "border-primary bg-primary/15 font-semibold text-foreground"
                : "border-border bg-panel text-muted-foreground hover:border-primary/40 hover:text-foreground"
            }`}
          >
            All ({rankedStatuses.length})
          </button>

          {rankedStatuses.map((s) => {
            const active = selectedId === s.node.node_id;
            return (
              <button
                key={s.node.node_id}
                type="button"
                onClick={() => setSelectedId(active ? null : s.node.node_id)}
                className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                  active
                    ? "border-primary bg-primary/15 font-semibold text-foreground"
                    : "border-border bg-panel text-muted-foreground hover:border-primary/40 hover:text-foreground"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: riskColor[s.risk] }}
                />
                <span>{s.node.location_name}</span>
                <span className="font-mono text-[11px] opacity-80">
                  {fmtNum(s.waterLevelCm, 0)}cm
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* 4. PRIMARY WORKSPACE: Ranked Node List / Inspector FIRST on mobile, Side-by-Side on desktop */}
      <div className="grid grid-cols-1 gap-3.5 sm:gap-4 lg:grid-cols-[1fr_420px]">
        {/* Ranked Street Nodes / Selected Node Inspector */}
        <div className="order-1 h-auto lg:order-2 lg:h-[560px]">
          {selected ? (
            <NodePanel
              status={selected}
              telemetry={telemetryByNode[selected.node.node_id] ?? []}
              onClose={() => setSelectedId(null)}
            />
          ) : (
            <RankedNodesPanel
              statuses={rankedStatuses}
              spatialByNode={spatialByNode}
              breakdownByNode={breakdownByNode}
              onSelect={setSelectedId}
            />
          )}
        </div>

        {/* Interactive Flood Map */}
        <div className="panel grid-bg relative order-2 h-[290px] overflow-hidden sm:h-[420px] lg:order-1 lg:h-[560px]">
          <ClientOnly fallback={<MapFallback />}>
            {mounted ? (
              <Suspense fallback={<MapFallback />}>
                {isLoading ? (
                  <MapFallback />
                ) : (
                  <FloodMap
                    statuses={rankedStatuses}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                )}
              </Suspense>
            ) : (
              <MapFallback />
            )}
          </ClientOnly>
          <MapLegend />
        </div>
      </div>

      {/* 5. Fleet KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4">
        <SummaryCard
          label="Active nodes"
          value={rankedStatuses.length.toString()}
          sub="Reporting"
        />
        <SummaryCard
          label="Under watch"
          value={rankedStatuses.filter((s) => s.risk !== "safe").length.toString()}
          sub="Elevated water level"
          accent="var(--color-risk-watch)"
        />
        <SummaryCard
          label="At risk (6h)"
          value={critical.length.toString()}
          sub="Predicted danger / critical"
          accent="var(--color-risk-danger)"
        />
        <SummaryCard
          label="Last forecast"
          value="just now"
          sub="Buntun Gauge + Triggers"
          accent="var(--color-primary)"
        />
      </div>

      {/* 6. Detailed Node Fleet Telemetry Table */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border p-3.5 sm:p-4">
          <h2 className="text-sm font-semibold">Node fleet</h2>
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Live telemetry
          </span>
        </div>

        <div className="divide-y divide-border md:hidden">
          {rankedStatuses.map((s) => (
            <button
              key={s.node.node_id}
              type="button"
              onClick={() => setSelectedId(s.node.node_id)}
              className={`flex w-full flex-col gap-2 p-3.5 text-left transition-colors active:bg-panel-elevated ${
                selectedId === s.node.node_id ? "bg-panel-elevated" : ""
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-foreground">
                    {s.node.location_name}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {s.node.node_id}
                  </div>
                </div>
                <RiskPill risk={s.risk} />
              </div>

              <div className="flex items-center justify-between rounded-lg bg-panel-elevated/60 px-2.5 py-1.5 font-mono text-xs">
                <div>
                  <span className="text-muted-foreground">Now: </span>
                  <span className="font-semibold">{fmtNum(s.waterLevelCm, 1)} cm</span>
                </div>
                <div>
                  <span className="text-muted-foreground">+6h: </span>
                  <span className="font-semibold">{fmtNum(s.peakForecastCm, 1)} cm</span>
                </div>
              </div>
            </button>
          ))}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead className="bg-panel-elevated/50 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Node</th>
                <th className="px-4 py-2 text-left font-medium">Location</th>
                <th className="px-4 py-2 text-right font-medium">Now (cm)</th>
                <th className="px-4 py-2 text-right font-medium">+6h peak</th>
                <th className="px-4 py-2 text-left font-medium">Status</th>
                <th className="px-4 py-2 text-left font-medium">Forecast</th>
              </tr>
            </thead>
            <tbody>
              {rankedStatuses.map((s) => (
                <tr
                  key={s.node.node_id}
                  className={`cursor-pointer border-t border-border transition-colors hover:bg-panel-elevated/70 ${
                    selectedId === s.node.node_id ? "bg-panel-elevated" : ""
                  }`}
                  onClick={() => setSelectedId(s.node.node_id)}
                >
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs">{s.node.node_id}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">{s.node.location_name}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono">{fmtNum(s.waterLevelCm, 1)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono">{fmtNum(s.peakForecastCm, 1)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <RiskPill risk={s.risk} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <RiskPill risk={s.forecastRisk} dashed />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function RankedNodesPanel({
  statuses,
  spatialByNode,
  breakdownByNode,
  onSelect,
}: {
  statuses: ReturnType<typeof useNodeStatuses>["statuses"];
  spatialByNode: Record<string, SpatialForecastResult>;
  breakdownByNode: Record<string, ThreatBreakdown>;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="panel flex h-full flex-col overflow-hidden p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            Street Risk Ranking
          </div>
          <h2 className="mt-0.5 text-base font-semibold tracking-tight sm:text-lg">
            All Monitored Nodes ({statuses.length})
          </h2>
        </div>
        <span className="rounded-full border border-border bg-panel-elevated px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Tap to inspect
        </span>
      </div>

      <p className="mt-1 text-xs text-muted-foreground">
        Ranked by live flood threat, water depth, and margin below historical Buntun flood trigger.
      </p>

      <div className="mt-3.5 flex flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5">
        {statuses.length === 0 ? (
          <div className="panel-elevated p-4 text-xs text-muted-foreground">
            Syncing street nodes…
          </div>
        ) : (
          statuses.map((s, idx) => {
            const spatial = spatialByNode[s.node.node_id];
            const breakdown = breakdownByNode[s.node.node_id];

            return (
              <button
                key={s.node.node_id}
                type="button"
                onClick={() => onSelect(s.node.node_id)}
                className="panel-elevated group cursor-pointer p-3.5 text-left transition-all hover:border-primary/60 active:scale-[0.99]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-panel font-mono text-[10px] font-bold text-muted-foreground">
                        #{idx + 1}
                      </span>
                      <span className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                        {s.node.location_name}
                      </span>
                    </div>
                    <div className="mt-0.5 pl-7 font-mono text-[10.5px] text-muted-foreground">
                      {s.node.node_id}
                      {" · "}
                      {typeof spatial?.marginM === "number" &&
                      typeof spatial?.trigger?.triggerStageM === "number" ? (
                        <span
                          className={
                            spatial.marginM <= 0
                              ? "font-semibold text-risk-critical"
                              : spatial.marginM <= 0.5
                                ? "font-semibold text-risk-warn"
                                : "text-muted-foreground"
                          }
                        >
                          {spatial.marginM >= 0
                            ? `${fmtNum(spatial.marginM, 2)}m below ${fmtNum(spatial.trigger.triggerStageM, 1)}m trigger (${spatial.trigger.observationCount ?? 0} obs)`
                            : `Exceeded ${fmtNum(spatial.trigger.triggerStageM, 1)}m trigger by ${fmtNum(Math.abs(spatial.marginM), 2)}m`}
                        </span>
                      ) : (
                        <span>Unanchored · 0 obs</span>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <div
                      className="font-mono text-sm font-bold"
                      style={{ color: riskColor[s.risk] }}
                    >
                      {fmtNum(s.waterLevelCm, 1)} cm
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      +6h: {fmtNum(s.peakForecastCm, 1)} cm
                    </div>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 pl-7">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <RiskPill risk={s.risk} />
                    {breakdown?.overrideReason && (
                      <span className="rounded-full border border-risk-critical/50 bg-risk-critical/15 px-2 py-0.5 font-mono text-[9.5px] font-bold uppercase text-risk-critical">
                        Override
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground">
                    Inspect →
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function RiskPill({ risk, dashed }: { risk: keyof typeof riskColor; dashed?: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
      style={{
        color: riskColor[risk],
        border: `1px ${dashed ? "dashed" : "solid"} ${riskColor[risk]}`,
        background: `color-mix(in oklch, ${riskColor[risk]} 12%, transparent)`,
      }}
    >
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: riskColor[risk] }} />
      {riskLabel[risk]}
    </span>
  );
}

function SummaryCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  accent?: string;
}) {
  return (
    <div className="panel bouncy p-3.5 sm:p-4">
      <div className="flex items-center gap-1.5 sm:gap-2">
        <span
          className="inline-block h-2 w-2 shrink-0 rounded-full"
          style={{ background: accent ?? "var(--color-primary)" }}
        />
        <div className="truncate font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground sm:text-[10px] sm:tracking-[0.2em]">
          {label}
        </div>
      </div>
      <div className="mt-1.5 font-mono text-xl font-semibold tracking-tight sm:mt-2 sm:text-2xl">
        {value}
      </div>
      <div className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-xs">{sub}</div>
    </div>
  );
}

function MapFallback() {
  return (
    <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
      Loading map…
    </div>
  );
}

function MapLegend() {
  const items: (keyof typeof riskColor)[] = ["safe", "watch", "warn", "danger", "critical"];
  return (
    <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] flex flex-wrap gap-x-2.5 gap-y-1 rounded-xl border border-border bg-panel/90 px-2.5 py-1.5 backdrop-blur sm:bottom-3 sm:left-3 sm:flex-col sm:gap-1 sm:p-2.5">
      <div className="hidden font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground sm:block">
        Risk
      </div>
      {items.map((r) => (
        <div key={r} className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: riskColor[r] }} />
          <span className="text-[10px] sm:text-[11px]">{riskLabel[r]}</span>
        </div>
      ))}
    </div>
  );
}