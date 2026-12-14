import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { hasRealTelemetry } from "@/lib/api";
import { getBuntunStatus } from "@/lib/buntun.functions";
import {
  evaluateStreetNodeSpatial,
  type SpatialForecastResult,
} from "@/lib/spatial.functions";
import { fetchOpenMeteoRain } from "@/lib/threat";
import type { ForecastPoint, NodeStatus, RiskLevel, TelemetryPoint } from "@/lib/types";
import { riskColor, riskLabel } from "@/lib/risk";
import { ForecastChart } from "./ForecastChart";

interface Props {
  status: NodeStatus;
  telemetry: TelemetryPoint[];
  onClose: () => void;
}

function numOrNull(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function fmtNum(val: unknown, digits = 2, fallback = "—"): string {
  const n = numOrNull(val);
  return n !== null ? n.toFixed(digits) : fallback;
}

export function NodePanel({ status, telemetry, onClose }: Props) {
  const getBuntunFn = useServerFn(getBuntunStatus);
  const evaluateSpatialFn = useServerFn(evaluateStreetNodeSpatial);

  const [spatial, setSpatial] = useState<SpatialForecastResult | null>(null);

  // True only when real hardware telemetry exists in Supabase
  const hasLiveSensor = hasRealTelemetry(status.node.node_id);
  const baselineCm = numOrNull(status.node.baseline_depth_cm) ?? 250;
  const rawWaterCm = numOrNull(status.waterLevelCm) ?? 0;
  const currentLevelCm = hasLiveSensor ? rawWaterCm : 0;
  const currentLevelM = currentLevelCm / 100;

  useEffect(() => {
    let cancelled = false;

    async function computeTriggerForecast() {
      try {
        const [buntun, rain] = await Promise.all([
          getBuntunFn(),
          fetchOpenMeteoRain().catch(() => null),
        ]);
        const res = await evaluateSpatialFn({
          data: {
            nodeId: status.node.node_id,
            nodeName: status.node.location_name,
            nodeLat: status.node.latitude,
            nodeLon: status.node.longitude,
            buntunCurrentM: buntun?.currentLevelM ?? 3.8,
            buntunObservedAt: buntun?.observedAt,
            upstreamBasinRainMm6h: buntun?.upstreamBasinRainMm6h ?? 0,
            upstreamBasinRainMaxPct: buntun?.upstreamBasinRainMaxPct ?? 0,
            localRainMax3Pct: rain?.maxNext3 ?? 0,
            noahStatus: "NORMAL",
            pagasaSignal: 0,
            localSensorDepthM: currentLevelM,
          },
        });
        if (!cancelled) setSpatial(res);
      } catch {
        // Fallback if offline
      }
    }

    computeTriggerForecast();
    return () => {
      cancelled = true;
    };
  }, [
    status.node.node_id,
    status.node.location_name,
    status.node.latitude,
    status.node.longitude,
    currentLevelM,
    getBuntunFn,
    evaluateSpatialFn,
  ]);

  const rawSpatial = spatial as unknown as Record<string, unknown> | null;
  const marginM = spatial
    ? (numOrNull(spatial.marginM) ?? numOrNull(rawSpatial?.deltaHM))
    : null;
  const triggerStageM = spatial
    ? (numOrNull(spatial.trigger?.triggerStageM) ?? numOrNull(rawSpatial?.eStreetNodeM))
    : null;
  const observationCount = numOrNull(spatial?.trigger?.observationCount) ?? 0;

  // Recalibrate +6h forecast curve using Buntun trigger margin
  const calibrated = useMemo(() => {
    if (!spatial) {
      return {
        forecasts: Array.from(
          { length: 6 },
          (_, i) =>
            ({
              node_id: status.node.node_id,
              target_forecast_timestamp: new Date(Date.now() + (i + 1) * 3600_000).toISOString(),
              predicted_water_distance_cm: baselineCm - currentLevelCm,
              confidence_percentage: 92 - i * 2,
            }) as ForecastPoint,
        ),
        peakM: currentLevelM,
        forecastRisk: "safe" as RiskLevel,
      };
    }

    const riverOvertopM = marginM !== null && marginM < 0 ? Math.abs(marginM) : 0;
    const localPondingM =
      riverOvertopM > 0 ? 0 : spatial.streetRiskLevel === "WARNING" ? 0.12 : 0;

    const target6hLevelM = Math.min(
      baselineCm / 100,
      Math.max(0, currentLevelM + riverOvertopM + localPondingM),
    );
    const target6hLevelCm = target6hLevelM * 100;

    const baseList: ForecastPoint[] =
      status.forecasts.length > 0
        ? status.forecasts
        : Array.from(
            { length: 6 },
            (_, i) =>
              ({
                node_id: status.node.node_id,
                target_forecast_timestamp: new Date(Date.now() + (i + 1) * 3600_000).toISOString(),
                predicted_water_distance_cm: baselineCm - currentLevelCm,
                confidence_percentage: 92 - i * 2,
              }) as ForecastPoint,
          );

    const adjustedForecasts = baseList.map((f, idx) => {
      const progress = (idx + 1) / baseList.length;
      const projectedLevelCm =
        currentLevelCm + (target6hLevelCm - currentLevelCm) * Math.pow(progress, 1.15);
      return {
        ...f,
        predicted_water_distance_cm: Math.max(0, baselineCm - projectedLevelCm),
      };
    });

    const peakCm = Math.max(
      currentLevelCm,
      ...adjustedForecasts.map((f) => baselineCm - f.predicted_water_distance_cm),
    );
    const peakM = Number((peakCm / 100).toFixed(2));

    const forecastRisk: RiskLevel =
      spatial.streetRiskLevel === "CRITICAL"
        ? "critical"
        : spatial.streetRiskLevel === "WARNING"
          ? "warn"
          : "safe";

    return { forecasts: adjustedForecasts, peakM, forecastRisk };
  }, [spatial, marginM, status, baselineCm, currentLevelCm, currentLevelM]);

  const deltaM = Number((calibrated.peakM - currentLevelM).toFixed(2));
  const currentRisk: RiskLevel = hasLiveSensor ? status.risk : "safe";
  const batteryVolts = numOrNull(status.latest?.battery_voltage);

  const effectiveTelemetry: TelemetryPoint[] = hasLiveSensor
    ? telemetry
    : Array.from(
        { length: 12 },
        (_, i) =>
          ({
            node_id: status.node.node_id,
            timestamp: new Date(Date.now() - (11 - i) * 2 * 3600_000).toISOString(),
            water_distance_cm: baselineCm,
            battery_voltage: 0,
          }) as TelemetryPoint,
      );

  const statusWithSeries = {
    ...status,
    waterLevelCm: currentLevelCm,
    risk: currentRisk,
    forecasts: calibrated.forecasts,
    peakForecastCm: calibrated.peakM * 100,
    forecastRisk: calibrated.forecastRisk,
    _telemetry: effectiveTelemetry,
  } as NodeStatus;

  return (
    <aside className="panel flex h-auto w-full flex-col overflow-hidden lg:h-full">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border p-3.5 sm:p-5">
        <div className="min-w-0">
          <div className="truncate font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            {status.node.node_id} · {status.node.gateway_id}
          </div>
          <h2 className="mt-1 truncate text-base font-semibold tracking-tight sm:text-lg">
            {status.node.location_name}
          </h2>
          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground sm:text-xs">
            {fmtNum(status.node.latitude, 4)}, {fmtNum(status.node.longitude, 4)}
          </div>
          {spatial && (
            <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-full border border-border bg-panel-elevated px-2.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {triggerStageM !== null && marginM !== null ? (
                <>
                  <span>
                    Trigger {fmtNum(triggerStageM, 1)}m ({observationCount} obs)
                  </span>
                  <span>·</span>
                  <span
                    style={{
                      color:
                        marginM <= 0
                          ? "var(--color-risk-critical)"
                          : marginM <= 0.5
                            ? "var(--color-risk-warn)"
                            : "var(--color-risk-safe)",
                    }}
                  >
                    {marginM >= 0
                      ? `${fmtNum(marginM, 2)}m below trigger`
                      : `${fmtNum(Math.abs(marginM), 2)}m over trigger`}
                  </span>
                </>
              ) : (
                <span>Unanchored · 0 historical flood obs</span>
              )}
            </div>
          )}
        </div>
        <button
          onClick={onClose}
          className="shrink-0 rounded-xl border border-border/60 p-2 text-muted-foreground transition-colors hover:bg-panel-elevated hover:text-foreground"
          aria-label="Close panel"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      {/* Scrollable Content Area */}
      <div className="flex-1 overflow-y-auto">
        <div className="grid grid-cols-2 gap-2.5 p-3.5 sm:gap-3 sm:p-5">
          <Stat
            label="Now"
            value={`${fmtNum(currentLevelM, 2)} m`}
            sub={hasLiveSensor ? riskLabel[currentRisk] : "Safe · Dry road"}
            color={riskColor[currentRisk]}
          />
          <Stat
            label="Peak +6h"
            value={`${fmtNum(calibrated.peakM, 2)} m`}
            sub={`${deltaM >= 0 ? "+" : ""}${fmtNum(deltaM, 2)} m${deltaM === 0 ? " · Stable" : ""}`}
            color={
              deltaM <= 0 && calibrated.forecastRisk !== "critical"
                ? "var(--color-risk-safe)"
                : riskColor[calibrated.forecastRisk]
            }
          />
        </div>

        <div className="px-3.5 sm:px-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
            <h3 className="text-sm font-medium">Water level trend</h3>
            <div className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground sm:text-[10px]">
              24h actual · +6h forecast
            </div>
          </div>
          <div className="panel-elevated p-2.5 sm:p-3">
            <ForecastChart status={statusWithSeries} />
          </div>
        </div>

        <div className="my-4 space-y-2 px-3.5 sm:my-5 sm:px-5">
          <h3 className="text-sm font-medium">Hourly forecast</h3>
          <div className="panel-elevated divide-y divide-border">
            {calibrated.forecasts.map((f) => {
              const predDist = numOrNull(f.predicted_water_distance_cm) ?? baselineCm;
              const levelM = Math.max(0, (baselineCm - predDist) / 100);
              const t = new Date(f.target_forecast_timestamp);
              const hoursAhead = Math.round(
                (t.getTime() - Date.now()) / (60 * 60_000),
              );
              return (
                <div
                  key={f.target_forecast_timestamp}
                  className="flex items-center justify-between px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 sm:gap-3">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      +{hoursAhead}h
                    </span>
                    <span className="font-mono text-xs">
                      {t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 sm:gap-3">
                    <span className="font-mono text-sm">{fmtNum(levelM, 2)} m</span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {f.confidence_percentage ?? 0}% conf
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <footer className="mt-auto flex shrink-0 items-center justify-between gap-3 border-t border-border p-3.5 sm:p-4">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <BatteryIcon voltage={batteryVolts ?? 0} />
          <div className="font-mono text-xs">
            <div className="text-foreground">
              {batteryVolts !== null && batteryVolts > 0 ? `${fmtNum(batteryVolts, 2)} V` : "Standby"}
            </div>
            <div className="text-[10px] text-muted-foreground">Node battery</div>
          </div>
        </div>
        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Sensor height {fmtNum(baselineCm / 100, 2)} m
        </div>
      </footer>
    </aside>
  );
}

function Stat({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div className="panel-elevated p-2.5 sm:p-3">
      <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 font-mono text-xl font-semibold tracking-tight sm:mt-1.5 sm:text-2xl">
        {value}
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-[11px] sm:text-xs">
        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
        <span className="truncate" style={{ color }}>{sub}</span>
      </div>
    </div>
  );
}

function BatteryIcon({ voltage }: { voltage: number }) {
  const pct = Math.max(0, Math.min(1, (voltage - 3.3) / (4.2 - 3.3)));
  const color = pct > 0.5 ? "var(--color-risk-safe)" : pct > 0.2 ? "var(--color-risk-warn)" : "var(--color-risk-critical)";
  return (
    <div className="flex h-4 w-8 items-center rounded-sm border border-border p-0.5">
      <div className="h-full rounded-[1px]" style={{ width: `${pct * 100}%`, background: color }} />
    </div>
  );
}