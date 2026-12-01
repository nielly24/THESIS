export interface Gateway {
  id: string;
  name: string;
  api_key: string;
  status: "online" | "offline";
  last_connected: string | null;
}

export interface Node {
  node_id: string;
  gateway_id: string;
  location_name: string;
  latitude: number;
  longitude: number;
  baseline_depth_cm: number;
}

export interface TelemetryPoint {
  node_id: string;
  water_distance_cm: number;
  battery_voltage: number | null;
  timestamp: string; // ISO
}

export interface ForecastPoint {
  node_id: string;
  predicted_water_distance_cm: number;
  target_forecast_timestamp: string;
  confidence_percentage?: number;
  created_at: string;
}

export type RiskLevel = "safe" | "watch" | "warn" | "danger" | "critical";

export interface NodeStatus {
  node: Node;
  latest: TelemetryPoint | null;
  forecasts: ForecastPoint[];
  waterLevelCm: number;
  peakForecastCm: number;
  risk: RiskLevel;
  forecastRisk: RiskLevel;
}

export interface ForecastInputs {
  rainMax6Pct: number;
  noah: "NORMAL" | "WARNING" | "CRITICAL";
  pagasaSignal: number;
  sources: {
    rain: boolean;
    noah: boolean;
    pagasa: boolean;
  };
}