import { describe, expect, it } from "vitest";
import { evaluateAlerts } from "./alerts";
import type { NodeStatus, RiskLevel } from "./types";

const status = (forecastRisk: RiskLevel): NodeStatus => ({
  node: { node_id: "N1", gateway_id: "g", location_name: "Buntun Bridge", latitude: 0, longitude: 0, baseline_depth_cm: 400 },
  latest: null,
  forecasts: [],
  waterLevelCm: 0,
  peakForecastCm: 350,
  risk: "safe",
  forecastRisk,
});

describe("evaluateAlerts", () => {
  it("alerts when a node's 6h forecast hits danger", () => {
    expect(evaluateAlerts([status("danger")], 10)).toHaveLength(1);
  });
  it("no alert for a warn-level forecast and threat index 70", () => {
    expect(evaluateAlerts([status("warn")], 70)).toHaveLength(0);
  });
  it("alerts when threat index exceeds 70", () => {
    const a = evaluateAlerts([], 71);
    expect(a).toHaveLength(1);
    expect(a[0].severity).toBe("warning");
  });
  it("threat index of 85 is critical", () => {
    expect(evaluateAlerts([], 85)[0].severity).toBe("critical");
  });
});
