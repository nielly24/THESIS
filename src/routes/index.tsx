import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, lazy, Suspense } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AppShell } from "@/components/AppShell";
import { HydroBuddy, type BuddyLevel } from "@/components/HydroBuddy";
import { NodePanel } from "@/components/NodePanel";
import { useNodeStatuses } from "@/hooks/useNodeStatuses";
import { hasRealTelemetry } from "@/lib/api";
import { getBuntunStatus } from "@/lib/buntun.functions";
import { getNoahStatus } from "@/lib/noah.functions";
import { getPagasaSignal } from "@/lib/pagasa.functions";
import { riskColor, riskLabel } from "@/lib/risk";
import {
  evaluateStreetNodeSpatial,
  type SpatialForecastResult,
} from "@/lib/spatial.functions";
import {
  computeThreatIndex,
  fetchOpenMeteoRain,
  type NoahStatus,
  type ThreatBreakdown,
} from "@/lib/threat";
import type { RiskLevel } from "@/lib/types";

const FloodMap = lazy(() =>
  import("@/components/FloodMap").then((m) => ({ default: m.FloodMap })),
);

export const Route = createFileRoute("/")({
  component: () => (
    <div className="flex min-h-screen flex-col overflow-x-hidden">
      <AppShell />
      <DashboardPage />
    </div>
  ),
});

function computeRiseRateCmPerMin(
  logs: Array<{ water_depth_cm?: number | null; recorded_at?: string | null }>,
): number {
  if (!logs || logs.length < 2) return 0;

  const valid = logs
    .map((l) => ({
      depthCm: typeof l.water_depth_cm === "number" ? l.water_depth_cm : null,
      ms: l.recorded_at ? Date.parse(l.recorded_at) : Number.NaN,
    }))
    .filter(
      (item): item is { depthCm: number; ms: number } =>
        item.depthCm !== null && !Number.isNaN(item.ms),
    )
    .sort((a, b) => b.ms - a.ms);

  if (valid.length < 2) return 0;
  const elapsedMin = (valid[0].ms - valid[1].ms) / 60_000;
  if (elapsedMin <= 0 || elapsedMin > 30) return 0;

  const rate = (valid[0].depthCm - valid[1].depthCm) / elapsedMin;
  return rate > 0 ? Number(rate.toFixed(2)) : 0;
}

function scoreToRiskLevel(total: number, currentCm: number): RiskLevel {
  if (total >= 100) return "critical";
  if (total > 70) return "danger";
  if (total > 30 || currentCm >= 15) return "warn";
  if (total > 15) return "watch";
  return "safe";
}

function DashboardPage() {
  const getBuntunFn = useServerFn(getBuntunStatus);
  const getNoahFn = useServerFn(getNoahStatus);
  const getPagasaFn = useServerFn(getPagasaSignal);
  const evaluateSpatialFn = useServerFn(evaluateStreetNodeSpatial);

  const { statuses, telemetryByNode, isLoading } = useNodeStatuses();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [spatialByNode, setSpatialByNode] = useState<Record<string, SpatialForecastResult>>({});

  // Live regional feeds shared between spatial evaluation, threat index, and HydroBuddy
  const [buntunCurrentM, setBuntunCurrentM] = useState<number | undefined>(undefined);
  const [rainMaxPct, setRainMaxPct] = useState<number>(0);
  const [noahStatus, setNoahStatus] = useState<NoahStatus>("NORMAL");
  const [pagasaSignal, setPagasaSignal] = useState<number>(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Compute hybrid Threat Index (with sensor override) per node
  const breakdownByNode: Record<string, ThreatBreakdown> = {};
  const calibratedStatuses = statuses.map((s) => {
    const hasLive = hasRealTelemetry(s.node.node_id);
    const currentCm = hasLive ? s.waterLevelCm : 0;
    const peakCm = currentCm;
    const riseRateCmPerMin = hasLive
      ? computeRiseRateCmPerMin(telemetryByNode[s.node.node_id] ?? [])
      : 0;

    const breakdown = computeThreatIndex({
      rainMaxPct,
      noah: noahStatus,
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

  const nodeIdsKey = statuses.map((s) => s.node.node_id).join(",");

  // Evaluate Buntun river vs. road elevation clearance and sync regional feeds
  useEffect(() => {
    if (!calibratedStatuses.length) return;
    let cancelled = false;

    async function syncSpatial() {
      try {
        const [buntun, rain, noahLive, pagasaLive] = await Promise.all([
          getBuntunFn().catch(() => null),
          fetchOpenMeteoRain().catch(() => null),
          getNoahFn().catch(() => null),
          getPagasaFn().catch(() => null),
        ]);

        if (cancelled) return;

        const currentRiverM = buntun?.currentLevelM ?? 3.8;
        const currentRainPct = rain?.maxNext3 ?? 0;
        const currentNoah: NoahStatus = noahLive?.ok ? noahLive.status : "NORMAL";
        const currentSignal = pagasaLive?.ok ? pagasaLive.signal : 0;

        setBuntunCurrentM(currentRiverM);
        setRainMaxPct(currentRainPct);
        setNoahStatus(currentNoah);
        setPagasaSignal(currentSignal);

        const entries = await Promise.all(
          calibratedStatuses.map(async (s) => {
            const res = await evaluateSpatialFn({
              data: {
                nodeId: s.node.node_id,
                nodeName: s.node.location_name,
                nodeLat: s.node.latitude,
                nodeLon: s.node.longitude,
                buntunCurrentM: currentRiverM,
                upstreamBasinRainMm6h: buntun?.upstreamBasinRainMm6h ?? 0,
                upstreamBasinRainMaxPct: buntun?.upstreamBasinRainMaxPct ?? 0,
                localRainMax3Pct: currentRainPct,
                noahStatus: currentNoah,
                pagasaSignal: currentSignal,
                localSensorDepthM: s.waterLevelCm / 100,
              },
            });
            return [s.node.node_id, res] as const;
          }),
        );
        if (!cancelled) {
          setSpatialByNode(Object.fromEntries(entries));
        }
      } catch {
        // Ignore transient network errors
      }
    }

    syncSpatial();
    return () => {
      cancelled = true;
    };
  }, [nodeIdsKey, getBuntunFn, getNoahFn, getPagasaFn, evaluateSpatialFn]);

  const selected = calibratedStatuses.find((s) => s.node.node_id === selectedId) ?? null;
  const critical = calibratedStatuses.filter(
    (s) => s.forecastRisk === "critical" || s.forecastRisk === "danger",
  );

  // Pick the user-selected node—or the node with the highest threat / lowest river clearance
  const focusStatus =
    selected ??
    [...calibratedStatuses].sort((a, b) => {
      const scoreA = breakdownByNode[a.node.node_id]?.total ?? 0;
      const scoreB = breakdownByNode[b.node.node_id]?.total ?? 0;
      if (scoreB !== scoreA) return scoreB - scoreA;

      const da = spatialByNode[a.node.node_id]?.deltaHM ?? Infinity;
      const db = spatialByNode[b.node.node_id]?.deltaHM ?? Infinity;
      return da - db;
    })[0] ??
    null;

  const focusSpatial = focusStatus ? spatialByNode[focusStatus.node.node_id] : undefined;
  const focusBreakdown = focusStatus ? breakdownByNode[focusStatus.node.node_id] : undefined;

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

  const buddyLevel: BuddyLevel = (() => {
    if (!focusStatus) return "nodata";
    const sensorRisk = focusStatus.risk;
    const spatialRisk = spatialToBuddyRisk(focusSpatial);
    return rank[spatialRisk] > rank[sensorRisk] ? spatialRisk : sensorRisk;
  })();

  const buddyPlace = focusStatus
    ? `${focusStatus.node.location_name}, Tuguegarao`
    : "Tuguegarao City";

  const buddyDetail = (() => {
    if (!focusStatus) return undefined;
    if (focusBreakdown?.overrideReason) {
      return `Sensor override active (${focusBreakdown.overrideReason}) at ${focusStatus.node.location_name}.`;
    }
    if (!focusSpatial) return undefined;

    const { deltaHM } = focusSpatial;
    const streetWaterCm = focusStatus.waterLevelCm;
    const waterNote =
      streetWaterCm > 0
        ? `Street sensor reads ${streetWaterCm.toFixed(1)} cm.`
        : "Road surface is dry (0.0 cm).";

    if (deltaHM >= 0) {
      return `${focusStatus.node.location_name} is still +${deltaHM.toFixed(2)} m above Cagayan River (Buntun Bridge). ${waterNote}`;
    }
    return `${focusStatus.node.location_name} is ${Math.abs(deltaHM).toFixed(2)} m below projected river level! ${waterNote}`;
  })();

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3.5 px-3.5 py-4 sm:gap-4 sm:px-6 sm:py-5">
      {/* Live AI-Enhanced Mascot Status Banner */}
      <HydroBuddy
        level={buddyLevel}
        place={buddyPlace}
        detail={buddyDetail}
        threatScore={focusBreakdown?.total}
        overrideReason={focusBreakdown?.overrideReason ?? null}
        depthM={focusStatus ? focusStatus.waterLevelCm / 100 : 0}
        rainMaxPct={rainMaxPct}
        buntunCurrentM={buntunCurrentM}
        clearanceM={focusSpatial?.deltaHM}
        activeNodeName={focusStatus?.node.location_name ?? null}
      />

      {/* Fleet summary */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4">
        <SummaryCard
          label="Active nodes"
          value={calibratedStatuses.length.toString()}
          sub="Reporting"
        />
        <SummaryCard
          label="Under watch"
          value={calibratedStatuses.filter((s) => s.risk !== "safe").length.toString()}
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
          sub="Elevation + Open-Meteo"
          accent="var(--color-primary)"
        />
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:gap-4 lg:grid-cols-[1fr_420px]">
        {/* Map */}
        <div className="panel grid-bg relative h-[340px] overflow-hidden sm:h-[460px] lg:h-[560px]">
          {mounted ? (
            <Suspense fallback={<MapFallback />}>
              {isLoading ? (
                <MapFallback />
              ) : (
                <FloodMap
                  statuses={calibratedStatuses}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              )}
            </Suspense>
          ) : (
            <MapFallback />
          )}
          <MapLegend />
        </div>

        {/* Side panel */}
        <div className="h-auto lg:h-[560px]">
          {selected ? (
            <NodePanel
              status={selected}
              telemetry={telemetryByNode[selected.node.node_id] ?? []}
              onClose={() => setSelectedId(null)}
            />
          ) : (
            <EmptyPanel statuses={calibratedStatuses} onSelect={setSelectedId} />
          )}
        </div>
      </div>

      {/* Node fleet — Mobile Card List (< md) + Desktop Table (>= md) */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border p-3.5 sm:p-4">
          <h2 className="text-sm font-semibold">Node fleet</h2>
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Live telemetry
          </span>
        </div>

        {/* Mobile stacked cards */}
        <div className="divide-y divide-border md:hidden">
          {calibratedStatuses.map((s) => (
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
                  <span className="font-semibold">{s.waterLevelCm.toFixed(1)} cm</span>
                </div>
                <div>
                  <span className="text-muted-foreground">+6h: </span>
                  <span className="font-semibold">{s.peakForecastCm.toFixed(1)} cm</span>
                </div>
              </div>
            </button>
          ))}
        </div>

        {/* Desktop table */}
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
              {calibratedStatuses.map((s) => (
                <tr
                  key={s.node.node_id}
                  className={`cursor-pointer border-t border-border transition-colors hover:bg-panel-elevated/70 ${
                    selectedId === s.node.node_id ? "bg-panel-elevated" : ""
                  }`}
                  onClick={() => setSelectedId(s.node.node_id)}
                >
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs">{s.node.node_id}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">{s.node.location_name}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono">{s.waterLevelCm.toFixed(1)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono">{s.peakForecastCm.toFixed(1)}</td>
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

function EmptyPanel({
  statuses,
  onSelect,
}: {
  statuses: ReturnType<typeof useNodeStatuses>["statuses"];
  onSelect: (id: string) => void;
}) {
  const highest = [...statuses].sort(
    (a, b) => b.peakForecastCm - a.peakForecastCm,
  )[0];
  return (
    <div className="panel flex h-full flex-col items-stretch p-4 sm:p-5">
      <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        Selection
      </div>
      <h2 className="mt-1 text-base font-semibold tracking-tight sm:text-lg">
        Tap a street node to inspect
      </h2>
      <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
        Pick any marker on the map or a neighborhood below to check its 24-hour water level and 6-hour outlook.
      </p>

      {highest && (
        <button
          onClick={() => onSelect(highest.node.node_id)}
          className="panel-elevated mt-4 cursor-pointer text-left transition-colors hover:border-primary/50 sm:mt-5"
        >
          <div className="p-3.5 sm:p-4">
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Highest projected risk
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <div className="text-sm font-semibold sm:text-base">{highest.node.location_name}</div>
              <div className="font-mono text-sm" style={{ color: riskColor[highest.forecastRisk] }}>
                {highest.peakForecastCm.toFixed(1)} cm
              </div>
            </div>
            <div className="mt-2">
              <RiskPill risk={highest.forecastRisk} dashed />
            </div>
          </div>
        </button>
      )}
    </div>
  );
}