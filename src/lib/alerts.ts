import type { NodeStatus } from "./types";

/** Threat Index at/above this (the "HIGH" band) raises a city-wide alert. */
export const THREAT_ALERT_THRESHOLD = 70;

export interface FloodAlert {
  id: string;
  severity: "warning" | "critical";
  title: string;
  detail: string;
}

/**
 * Combined trigger: any node whose 6h forecast reaches danger/critical,
 * OR a Threat Index above the HIGH band. Deterministic — no ML.
 */
export function evaluateAlerts(statuses: NodeStatus[], threatTotal: number | null): FloodAlert[] {
  const alerts: FloodAlert[] = [];
  for (const s of statuses) {
    if (s.forecastRisk !== "danger" && s.forecastRisk !== "critical") continue;
    alerts.push({
      id: `node-${s.node.node_id}-${s.forecastRisk}`,
      severity: s.forecastRisk === "critical" ? "critical" : "warning",
      title: `Projected flooding at ${s.node.location_name}`,
      detail: `Water level forecast to reach ${s.peakForecastCm} cm within 6 hours.`,
    });
  }
  if (threatTotal !== null && threatTotal > THREAT_ALERT_THRESHOLD) {
    alerts.push({
      id: `threat-${threatTotal >= 100 ? "critical" : "high"}`,
      severity: threatTotal >= 85 ? "critical" : "warning",
      title: "Tuguegarao flood threat is high",
      detail: `Flood Threat Index is ${threatTotal}/100.`,
    });
  }
  return alerts;
}
