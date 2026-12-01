import type { Gateway, Node, TelemetryPoint, ForecastPoint } from "./types";

// Seed gateways + nodes representing a small watershed
export const seedGateways: Gateway[] = [
  {
    id: "gw-001",
    name: "Riverside Gateway",
    api_key: "flw_gw001_9f2ac4bd7e6118af",
    status: "online",
    last_connected: new Date(Date.now() - 45_000).toISOString(),
  },
  {
    id: "gw-002",
    name: "Highland Relay",
    api_key: "flw_gw002_11e0b8c453aa9d20",
    status: "online",
    last_connected: new Date(Date.now() - 2 * 60_000).toISOString(),
  },
];

export const seedNodes: Node[] = [
  {
    node_id: "node-a1",
    gateway_id: "gw-001",
    location_name: "Marikina Bridge",
    latitude: 14.6349,
    longitude: 121.0987,
    baseline_depth_cm: 400,
  },
  {
    node_id: "node-a2",
    gateway_id: "gw-001",
    location_name: "Nangka Confluence",
    latitude: 14.6712,
    longitude: 121.1108,
    baseline_depth_cm: 380,
  },
  {
    node_id: "node-a3",
    gateway_id: "gw-001",
    location_name: "Tumana Lowland",
    latitude: 14.6521,
    longitude: 121.1055,
    baseline_depth_cm: 350,
  },
  {
    node_id: "node-b1",
    gateway_id: "gw-002",
    location_name: "Montalban Ridge",
    latitude: 14.7305,
    longitude: 121.1442,
    baseline_depth_cm: 500,
  },
];

/**
 * Deterministic-ish sine + noise generator so the mock feels alive
 * but stable across renders within a session.
 */
function seedRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

export function generateTelemetry(node: Node, hours = 24): TelemetryPoint[] {
  const rand = seedRandom(node.node_id.charCodeAt(node.node_id.length - 1) * 137);
  const now = Date.now();
  const points: TelemetryPoint[] = [];
  // Distance from sensor to water surface. Smaller distance = higher water.
  const baseDistance = node.baseline_depth_cm * 0.75;
  for (let i = hours * 4; i >= 0; i--) {
    const t = now - i * 15 * 60_000; // every 15 min
    const phase = (i / (hours * 4)) * Math.PI * 2;
    const trend = -20 * Math.sin(phase * 0.5); // rising over time
    const noise = (rand() - 0.5) * 8;
    const distance = Math.max(20, baseDistance + trend + noise);
    points.push({
      node_id: node.node_id,
      water_distance_cm: Math.round(distance * 10) / 10,
      battery_voltage: Math.round((3.9 + rand() * 0.3) * 100) / 100,
      timestamp: new Date(t).toISOString(),
    });
  }
  return points;
}

export function generateForecast(node: Node, latest: TelemetryPoint): ForecastPoint[] {
  const rand = seedRandom(node.node_id.charCodeAt(0) * 91);
  const forecasts: ForecastPoint[] = [];
  const now = Date.now();
  let distance = latest.water_distance_cm;
  for (let h = 1; h <= 6; h++) {
    // Simulate rainfall pushing water level up (distance down)
    const rainfallEffect = 6 + rand() * 10;
    distance = Math.max(10, distance - rainfallEffect);
    forecasts.push({
      node_id: node.node_id,
      predicted_water_distance_cm: Math.round(distance * 10) / 10,
      target_forecast_timestamp: new Date(now + h * 60 * 60_000).toISOString(),
      confidence_percentage: Math.round(95 - h * 4 - rand() * 5),
      created_at: new Date(now).toISOString(),
    });
  }
  return forecasts;
}
