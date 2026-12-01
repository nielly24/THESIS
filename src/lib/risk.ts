import type { RiskLevel } from "./types";

/** Water level (cm above baseline floor) → risk level.
 *  Thresholds are expressed as fraction of node's baseline depth. */
export function riskFromLevel(waterLevelCm: number, baselineCm: number): RiskLevel {
  const ratio = waterLevelCm / baselineCm;
  if (ratio >= 0.9) return "critical";
  if (ratio >= 0.75) return "danger";
  if (ratio >= 0.6) return "warn";
  if (ratio >= 0.45) return "watch";
  return "safe";
}

export const riskColor: Record<RiskLevel, string> = {
  safe: "oklch(0.78 0.16 165)",
  watch: "oklch(0.85 0.16 95)",
  warn: "oklch(0.78 0.17 65)",
  danger: "oklch(0.7 0.2 35)",
  critical: "oklch(0.62 0.25 25)",
};

export const riskLabel: Record<RiskLevel, string> = {
  safe: "Safe",
  watch: "Watch",
  warn: "Warning",
  danger: "Danger",
  critical: "Critical",
};

export const riskRadiusM: Record<RiskLevel, number> = {
  safe: 180,
  watch: 260,
  warn: 380,
  danger: 520,
  critical: 720,
};
