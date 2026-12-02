/**
 * Frontend API client — Lovable Cloud (Supabase) for gateways/nodes/telemetry.
 *
 * Real stored telemetry (pushed by gateways through /api/public/gateway/upload)
 * always wins. Nodes with no stored readings stay at 0 cm (dry baseline) until
 * hardware telemetry is received.
 *
 * Ownership: every gateway/node row carries owner_id = auth.uid(). RLS
 * scopes reads to the owner (admins see all); telemetry is publicly readable.
 */

import { supabase } from "@/integrations/supabase/client";
import type { Gateway, Node, TelemetryPoint, ForecastPoint } from "./types";
import { generateForecast } from "./mock-data";

export const MOCK_MODE = false; // real backend for provisioning

// Series keyed by node_id, seeded with flat dry baseline on first read.
const telemetryStore = new Map<string, TelemetryPoint[]>();
const forecastStore = new Map<string, ForecastPoint[]>();
const nodeRegistry = new Map<string, Node>();

// Nodes that have real stored readings in Supabase.
const realNodes = new Set<string>();
const lastRealTs = new Map<string, string>();

export function hasRealTelemetry(nodeId: string): boolean {
  return realNodes.has(nodeId);
}

interface RealRow {
  node_id: string;
  water_distance_cm: number;
  battery_voltage: number | null;
  recorded_at: string;
}

function toPoint(row: RealRow): TelemetryPoint {
  return {
    node_id: row.node_id,
    water_distance_cm: row.water_distance_cm,
    battery_voltage: row.battery_voltage,
    timestamp: row.recorded_at,
  };
}

function buildDrySeries(node: Node, hours = 24): TelemetryPoint[] {
  const now = Date.now();
  return Array.from({ length: hours }, (_, i) => ({
    node_id: node.node_id,
    water_distance_cm: node.baseline_depth_cm,
    battery_voltage: null,
    timestamp: new Date(now - (hours - 1 - i) * 3600_000).toISOString(),
  }));
}

function ensureSeries(node: Node) {
  nodeRegistry.set(node.node_id, node);
  if (!telemetryStore.has(node.node_id)) {
    const series = buildDrySeries(node, 24);
    telemetryStore.set(node.node_id, series);
    forecastStore.set(node.node_id, generateForecast(node, series[series.length - 1]));
  }
}

async function fetchRealTelemetry(nodeId: string): Promise<TelemetryPoint[] | null> {
  const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const { data, error } = await supabase
    .from("telemetry")
    .select("node_id, water_distance_cm, battery_voltage, recorded_at")
    .eq("node_id", nodeId)
    .gte("recorded_at", since)
    .order("recorded_at", { ascending: true });
  if (error || !data?.length) {
    realNodes.delete(nodeId);
    return null;
  }
  const series = data.map((row: RealRow) => toPoint(row));
  realNodes.add(nodeId);
  lastRealTs.set(nodeId, series[series.length - 1].timestamp);
  return series;
}

export const api = {
  async listGateways(): Promise<Gateway[]> {
    const { data, error } = await supabase
      .from("gateways")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      api_key: g.api_key,
      status: (g.status as "online" | "offline") ?? "offline",
      last_connected: g.last_connected,
    }));
  },

  async createGateway(name: string): Promise<Gateway> {
    const { data: userData } = await supabase.auth.getUser();
    const uid = userData.user?.id;
    if (!uid) throw new Error("Not signed in");
    const { data, error } = await supabase
      .from("gateways")
      .insert({ name, owner_id: uid })
      .select()
      .single();
    if (error) throw error;
    return {
      id: data.id,
      name: data.name,
      api_key: data.api_key,
      status: (data.status as "online" | "offline") ?? "offline",
      last_connected: data.last_connected,
    };
  },

  async deleteGateway(id: string): Promise<void> {
    const { error } = await supabase.from("gateways").delete().eq("id", id);
    if (error) throw error;
  },

  async deleteNode(nodeId: string): Promise<void> {
    const { error } = await supabase.from("nodes").delete().eq("node_id", nodeId);
    if (error) throw error;
    telemetryStore.delete(nodeId);
    forecastStore.delete(nodeId);
    nodeRegistry.delete(nodeId);
    realNodes.delete(nodeId);
    lastRealTs.delete(nodeId);
  },

  async listNodes(): Promise<Node[]> {
    const { data, error } = await supabase
      .from("nodes")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw error;
    const nodes: Node[] = (data ?? []).map((n) => ({
      node_id: n.node_id,
      gateway_id: n.gateway_id,
      location_name: n.location_name,
      latitude: n.latitude,
      longitude: n.longitude,
      baseline_depth_cm: n.baseline_depth_cm,
    }));
    nodes.forEach(ensureSeries);
    return nodes;
  },

  async createNode(input: Node): Promise<Node> {
    const { data: userData } = await supabase.auth.getUser();
    const uid = userData.user?.id;
    if (!uid) throw new Error("Not signed in");
    const { data, error } = await supabase
      .from("nodes")
      .insert({ ...input, owner_id: uid })
      .select()
      .single();
    if (error) throw error;
    const node: Node = {
      node_id: data.node_id,
      gateway_id: data.gateway_id,
      location_name: data.location_name,
      latitude: data.latitude,
      longitude: data.longitude,
      baseline_depth_cm: data.baseline_depth_cm,
    };
    ensureSeries(node);
    return node;
  },

  async telemetry(nodeId: string, _hours = 24): Promise<TelemetryPoint[]> {
    const real = await fetchRealTelemetry(nodeId);
    if (real) return real;
    const node = nodeRegistry.get(nodeId);
    if (node) ensureSeries(node);
    return telemetryStore.get(nodeId) ?? [];
  },

  async forecasts(nodeId: string): Promise<ForecastPoint[]> {
    const telem = await api.telemetry(nodeId);
    const latest = telem[telem.length - 1];
    const node = nodeRegistry.get(nodeId);
    if (!node || !latest) return [];
    if (realNodes.has(nodeId)) return generateForecast(node, latest);
    ensureSeries(node);
    return forecastStore.get(nodeId) ?? [];
  },
};

type WsMessage =
  | { type: "telemetry"; payload: TelemetryPoint }
  | { type: "forecast"; payload: ForecastPoint };

type Listener = (msg: WsMessage) => void;

/**
 * Live updates — polls Supabase for newly ingested gateway telemetry.
 */
export function subscribe(listener: Listener): () => void {
  const timer = setInterval(async () => {
    for (const nodeId of Array.from(nodeRegistry.keys())) {
      const since = lastRealTs.get(nodeId) ?? new Date(Date.now() - 60_000).toISOString();
      const { data } = await supabase
        .from("telemetry")
        .select("node_id, water_distance_cm, battery_voltage, recorded_at")
        .eq("node_id", nodeId)
        .gt("recorded_at", since)
        .order("recorded_at", { ascending: true })
        .limit(100);
      for (const row of (data ?? []) as RealRow[]) {
        realNodes.add(nodeId);
        lastRealTs.set(nodeId, row.recorded_at);
        listener({ type: "telemetry", payload: toPoint(row) });
      }
    }
  }, 5000);
  return () => clearInterval(timer);
}