import { describe, expect, it } from "vitest";
import { DEFAULT_FORECAST_INPUTS, environmentalRiseCm, generateForecast } from "./forecast";
import type { ForecastInputs, Node, TelemetryPoint } from "./types";

const node: Node = {
  node_id: "TUG-1",
  gateway_id: "GW-1",
  location_name: "Buntun Bridge",
  latitude: 17.613914,
  longitude: 121.690178,
  baseline_depth_cm: 400,
};

function reading(distance: number, hoursAgo: number): TelemetryPoint {
  return {
    node_id: node.node_id,
    water_distance_cm: distance,
    battery_voltage: 3.9,
    timestamp: new Date(Date.UTC(2026, 11, 1, 0) - hoursAgo * 60 * 60_000).toISOString(),
  };
}

const flatTelemetry = [reading(300, 3), reading(300, 0)];

describe("six-hour deterministic forecast", () => {
  it("keeps a flat sensor trend flat when environmental feeds are normal", () => {
    const forecast = generateForecast(node, flatTelemetry, DEFAULT_FORECAST_INPUTS, Date.UTC(2026, 11, 1));
    expect(forecast).toHaveLength(6);
    expect(forecast[5]?.predicted_water_distance_cm).toBe(300);
  });

  it("adds a 12 cm six-hour adjustment at 100% rain probability", () => {
    const inputs: ForecastInputs = { ...DEFAULT_FORECAST_INPUTS, rainMax6Pct: 100 };
    expect(environmentalRiseCm(inputs)).toBe(12);
    const forecast = generateForecast(node, flatTelemetry, inputs, Date.UTC(2026, 11, 1));
    expect(forecast[5]?.predicted_water_distance_cm).toBe(288);
  });

  it("adds 8 cm for a NOAH warning and 16 cm for critical", () => {
    expect(environmentalRiseCm({ ...DEFAULT_FORECAST_INPUTS, noah: "WARNING" })).toBe(8);
    expect(environmentalRiseCm({ ...DEFAULT_FORECAST_INPUTS, noah: "CRITICAL" })).toBe(16);
  });

  it("adds 2 cm per PAGASA signal level", () => {
    expect(environmentalRiseCm({ ...DEFAULT_FORECAST_INPUTS, pagasaSignal: 3 })).toBe(6);
  });

  it("projects the recent sensor trend and combines all four inputs", () => {
    const risingTelemetry = [reading(303, 3), reading(300, 0)];
    const inputs: ForecastInputs = {
      rainMax6Pct: 100,
      noah: "CRITICAL",
      pagasaSignal: 5,
      sources: { rain: true, noah: true, pagasa: true },
    };
    const forecast = generateForecast(node, risingTelemetry, inputs, Date.UTC(2026, 11, 1));
    // Sensor trend adds 6 cm, and environmental inputs add 12 + 16 + 10 cm.
    expect(forecast[5]?.predicted_water_distance_cm).toBe(266);
  });
});