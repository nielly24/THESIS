import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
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

export function NodePanel({ status, telemetry, onClose }: Props) {
  const getBuntunFn = useServerFn(getBuntunStatus);
  const evaluateSpatialFn = useServerFn(evaluateStreetNodeSpatial);

  const [spatial, setSpatial] = useState<SpatialForecastResult | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function computeElevationForecast() {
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
            upstreamBasinRainMm6h: buntun?.upstreamBasinRainMm6h ?? 0,
            upstreamBasinRainMaxPct: buntun?.upstreamBasinRainMaxPct ?? 0,
            localRainMax3Pct: rain?.maxNext3 ?? 0,
            noahStatus: "NORMAL",
            pagasaSignal: 0,
            localSensorDepthM: Math.max(0, status.waterLevelCm / 100),
          },
        });
        if (!cancelled) setSpatial(res);
      } catch {
        // Fallback to raw status if offline
      }
    }

    computeElevationForecast();
    return () => {
      cancelled = true;
    };
  }, [
    status.node.node_id,
    status.node.location_name,
    status.node.latitude,
    status.node.longitude,
    status.waterLevelCm,
    getBuntunFn,
    evaluateSpatialFn,
  ]);

  const baseline = status.node.baseline_depth_cm;
  const currentLevel = status.waterLevelCm;

  // Recalibrate +6h forecast curve using Buntun elevation delta (ΔH)
  const calibrated = useMemo(() => {
    if (!spatial) {
      return {
        forecasts: status.forecasts,
        peakCm: status.peakForecastCm,
        forecastRisk: status.forecastRisk,
      };
    }

    // River overtopping height in cm (0 if river stays below street elevation)
    const riverOvertopCm = spatial.deltaHM < 0 ? Math.abs(spatial.deltaHM) * 100 : 0;
    // Minor local rain ponding contribution if river hasn't breached street elevation
    const localPondingCm =
      riverOvertopCm > 0 ? 0 : spatial.streetRiskLevel === "WARNING" ? 12 : 0;

    const target6hLevelCm = Math.min(
      baseline,
      Math.max(0, currentLevel + riverOvertopCm + localPondingCm),
    );

    const baseList: ForecastPoint[] =
      status.forecasts.length > 0
        ? status.forecasts
        : Array.from(
            { length: 6 },
            (_, i) =>
              ({
                node_id: status.node.node_id,
                target_forecast_timestamp: new Date(Date.now() + (i + 1) * 3600_000).toISOString(),
                predicted_water_distance_cm: baseline - currentLevel,
                confidence_percentage: 92 - i * 2,
              }) as ForecastPoint,
          );

    const adjustedForecasts = baseList.map((f, idx) => {
      const progress = (idx + 1) / baseList.length;
      // Smooth hydraulic rise curve toward target 6h level
      const projectedLevelCm =
        currentLevel + (target6hLevelCm - currentLevel) * Math.pow(progress, 1.15);
      return {
        ...f,
        predicted_water_distance_cm: Math.max(0, baseline - projectedLevelCm),
      };
    });

    const peakCm = Number(
      Math.max(
        currentLevel,
        ...adjustedForecasts.map((f) => baseline - f.predicted_water_distance_cm),
      ).toFixed(1),
    );

    const forecastRisk: RiskLevel =
      spatial.streetRiskLevel === "CRITICAL"
        ? "critical"
        : spatial.streetRiskLevel === "WARNING"
          ? "warn"
          : "safe";

    return { forecasts: adjustedForecasts, peakCm, forecastRisk };
  }, [spatial, status, baseline, currentLevel]);

  const delta = calibrated.peakCm - currentLevel;

  const statusWithSeries = {
    ...status,
    forecasts: calibrated.forecasts,
    peakForecastCm: calibrated.peakCm,
    forecastRisk: calibrated.forecastRisk,
    _telemetry: telemetry,
  } as NodeStatus;

  return (
    <aside className="panel flex h-full w-full flex-col overflow-hidden">
      <header className="flex items-start justify-between gap-3 border-b border-border p-5">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            {status.node.node_id} · {status.node.gateway_id}
          </div>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">{status.node.location_name}</h2>
          <div className="mt-0.5 font-mono text-xs text-muted-foreground">
            {status.node.latitude.toFixed(4)}, {status.node.longitude.toFixed(4)}
          </div>
          {spatial && (
            <div className="mt-1.5 inline-flex items-center gap-1.5 rounded border border-border bg-panel-elevated px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              <span>Elev {spatial.eStreetNodeM.toFixed(1)}m ASL</span>
              <span>·</span>
              <span
                style={{
                  color:
                    spatial.deltaHM <= 0
                      ? "var(--color-risk-critical)"
                      : "var(--color-risk-safe)",
                }}
              >
                Buffer {spatial.deltaHM >= 0 ? "+" : ""}
                {spatial.deltaHM.toFixed(2)}m vs Buntun
              </span>
            </div>
          )}
        </div>
        <button
          onClick={onClose}
          className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-panel-elevated hover:text-foreground"
          aria-label="Close panel"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <div className="grid grid-cols-2 gap-3 p-5">
        <Stat
          label="Now"
          value={`${currentLevel} cm`}
          sub={riskLabel[status.risk]}
          color={riskColor[status.risk]}
        />
        <Stat
          label="Peak +6h"
          value={`${calibrated.peakCm} cm`}
          sub={`${delta >= 0 ? "+" : ""}${delta.toFixed(1)} cm`}
          color={riskColor[calibrated.forecastRisk]}
        />
      </div>

      <div className="px-5">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-medium">Water level trend</h3>
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            24h actual · DEM +6h forecast
          </div>
        </div>
        <div className="panel-elevated p-3">
          <ForecastChart status={statusWithSeries} />
        </div>
      </div>

      <div className="mt-5 space-y-2 px-5">
        <h3 className="text-sm font-medium">Hourly forecast</h3>
        <div className="panel-elevated divide-y divide-border">
          {calibrated.forecasts.map((f) => {
            const level = baseline - f.predicted_water_distance_cm;
            const t = new Date(f.target_forecast_timestamp);
            const hoursAhead = Math.round(
              (t.getTime() - Date.now()) / (60 * 60_000),
            );
            return (
              <div
                key={f.target_forecast_timestamp}
                className="flex items-center justify-between px-3 py-2"
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    +{hoursAhead}h
                  </span>
                  <span className="font-mono text-xs">
                    {t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm">{level.toFixed(1)} cm</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {f.confidence_percentage}% conf
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <footer className="mt-auto flex items-center justify-between gap-3 border-t border-border p-4">
        <div className="flex items-center gap-3">
          <BatteryIcon voltage={status.latest?.battery_voltage ?? 0} />
          <div className="font-mono text-xs">
            <div className="text-foreground">
              {status.latest?.battery_voltage?.toFixed(2) ?? "—"} V
            </div>
            <div className="text-[10px] text-muted-foreground">Node battery</div>
          </div>
        </div>
        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Baseline {baseline} cm
        </div>
      </footer>
    </aside>
  );
}

function Stat({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div className="panel-elevated p-3">
      <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-1.5 font-mono text-2xl font-semibold tracking-tight">{value}</div>
      <div className="mt-1 flex items-center gap-1.5 text-xs">
        <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />
        <span style={{ color }}>{sub}</span>
      </div>
    </div>
  );
}

function BatteryIcon({ voltage }: { voltage: number }) {
  const pct = Math.max(0, Math.min(1, (voltage - 3.3) / (4.2 - 3.3)));
  const color = pct > 0.5 ? "var(--color-risk-safe)" : pct > 0.2 ? "var(--color-risk-warn)" : "var(--color-risk-critical)";
  return (
    <div className="flex h-4 w-8 items-center rounded-sm border border-border p-[2px]">
      <div className="h-full rounded-[1px]" style={{ width: `${pct * 100}%`, background: color }} />
    </div>
  );
}