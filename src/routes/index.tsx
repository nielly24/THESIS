import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, lazy, Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { NodePanel } from "@/components/NodePanel";
import { useNodeStatuses } from "@/hooks/useNodeStatuses";
import { riskColor, riskLabel } from "@/lib/risk";

const FloodMap = lazy(() =>
  import("@/components/FloodMap").then((m) => ({ default: m.FloodMap })),
);

export const Route = createFileRoute("/")({
  component: () => (
    <div className="flex min-h-screen flex-col">
      <AppShell />
      <DashboardPage />
    </div>
  ),
});

function DashboardPage() {
  const { statuses, telemetryByNode, isLoading } = useNodeStatuses();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Normalize uncalibrated mock peaks when a node has no live hardware packets yet
  const calibratedStatuses = statuses.map((s) => {
    const hasLive = Boolean(s.latest) && (telemetryByNode[s.node.node_id]?.length ?? 0) > 0;
    const currentCm = hasLive ? s.waterLevelCm : 0;
    const peakCm = hasLive ? Math.max(currentCm, s.peakForecastCm) : 0;
    return {
      ...s,
      waterLevelCm: currentCm,
      peakForecastCm: peakCm,
      risk: hasLive ? s.risk : ("safe" as const),
      forecastRisk: hasLive ? s.forecastRisk : ("safe" as const),
    };
  });

  const selected = calibratedStatuses.find((s) => s.node.node_id === selectedId) ?? null;
  const critical = calibratedStatuses.filter(
    (s) => s.forecastRisk === "critical" || s.forecastRisk === "danger",
  );

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 px-6 py-5">
      {/* Fleet summary */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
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
          sub="DEM + Open-Meteo · hourly"
          accent="var(--color-primary)"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_420px]">
        {/* Map */}
        <div className="panel grid-bg relative h-[560px] overflow-hidden">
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
        <div className="h-[560px]">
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

      {/* Node table */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border p-4">
          <h2 className="text-sm font-semibold">Node fleet</h2>
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Live telemetry
          </span>
        </div>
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
                <td className="px-4 py-2.5 font-mono text-xs">{s.node.node_id}</td>
                <td className="px-4 py-2.5">{s.node.location_name}</td>
                <td className="px-4 py-2.5 text-right font-mono">{s.waterLevelCm.toFixed(1)}</td>
                <td className="px-4 py-2.5 text-right font-mono">{s.peakForecastCm.toFixed(1)}</td>
                <td className="px-4 py-2.5">
                  <RiskPill risk={s.risk} />
                </td>
                <td className="px-4 py-2.5">
                  <RiskPill risk={s.forecastRisk} dashed />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RiskPill({ risk, dashed }: { risk: keyof typeof riskColor; dashed?: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px]"
      style={{
        color: riskColor[risk],
        border: `1px ${dashed ? "dashed" : "solid"} ${riskColor[risk]}`,
        background: `color-mix(in oklch, ${riskColor[risk]} 10%, transparent)`,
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
    <div className="panel p-4">
      <div className="flex items-center gap-2">
        <span
          className="inline-block h-2 w-2 rounded-full"
          style={{ background: accent ?? "var(--color-primary)" }}
        />
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
          {label}
        </div>
      </div>
      <div className="mt-2 font-mono text-2xl font-semibold tracking-tight">{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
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
    <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex flex-col gap-1 rounded-md border border-border bg-panel/85 p-2.5 backdrop-blur">
      <div className="mb-0.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
        Risk
      </div>
      {items.map((r) => (
        <div key={r} className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ background: riskColor[r] }} />
          <span className="text-[11px]">{riskLabel[r]}</span>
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
    <div className="panel flex h-full flex-col items-stretch p-5">
      <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        Selection
      </div>
      <h2 className="mt-1 text-lg font-semibold tracking-tight">
        Pick a node to inspect
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Click any marker on the map or a row in the fleet table to open its
        24-hour trend and 6-hour DEM forecast.
      </p>

      {highest && (
        <button
          onClick={() => onSelect(highest.node.node_id)}
          className="panel-elevated mt-5 cursor-pointer text-left transition-colors hover:border-primary/50"
        >
          <div className="p-4">
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Highest projected risk
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <div className="text-base font-semibold">{highest.node.location_name}</div>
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

      <div className="mt-auto rounded-md border border-border bg-panel-elevated/50 p-3">
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
          Pipeline
        </div>
        <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Gateway ingests LoRa telemetry → backend merges 24h history with
          Open-Meteo &amp; DEM elevation → dashboard streams live updates.
        </div>
      </div>
    </div>
  );
}