import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, subscribe } from "@/lib/api";
import type { NodeStatus, TelemetryPoint, ForecastPoint, Node } from "@/lib/types";
import { riskFromLevel } from "@/lib/risk";

export function useNodeStatuses() {
  const nodesQuery = useQuery({ queryKey: ["nodes"], queryFn: api.listNodes });
  const gatewaysQuery = useQuery({ queryKey: ["gateways"], queryFn: api.listGateways });

  const [telemetryByNode, setTelemetryByNode] = useState<Record<string, TelemetryPoint[]>>({});
  const [forecastsByNode, setForecastsByNode] = useState<Record<string, ForecastPoint[]>>({});

  // Load initial series for every node
  useEffect(() => {
    const nodes = nodesQuery.data;
    if (!nodes) return;
    let cancelled = false;
    (async () => {
      const [telem, fore] = await Promise.all([
        Promise.all(nodes.map((n) => api.telemetry(n.node_id, 24))),
        Promise.all(nodes.map((n) => api.forecasts(n.node_id))),
      ]);
      if (cancelled) return;
      const tMap: Record<string, TelemetryPoint[]> = {};
      const fMap: Record<string, ForecastPoint[]> = {};
      nodes.forEach((n, i) => {
        tMap[n.node_id] = telem[i];
        fMap[n.node_id] = fore[i];
      });
      setTelemetryByNode(tMap);
      setForecastsByNode(fMap);
    })();
    return () => { cancelled = true; };
  }, [nodesQuery.data]);

  // Live updates
  useEffect(() => {
    const unsub = subscribe((msg) => {
      if (msg.type === "telemetry") {
        setTelemetryByNode((prev) => {
          const list = prev[msg.payload.node_id] ?? [];
          const next = [...list, msg.payload];
          if (next.length > 24 * 4 + 20) next.shift();
          return { ...prev, [msg.payload.node_id]: next };
        });
      } else if (msg.type === "forecast") {
        setForecastsByNode((prev) => {
          const list = prev[msg.payload.node_id] ?? [];
          return { ...prev, [msg.payload.node_id]: [...list, msg.payload] };
        });
      }
    });
    return unsub;
  }, []);

  const statuses = useMemo<NodeStatus[]>(() => {
    const nodes: Node[] = nodesQuery.data ?? [];
    return nodes.map((node) => {
      const telem = telemetryByNode[node.node_id] ?? [];
      const forecasts = forecastsByNode[node.node_id] ?? [];
      const latest = telem[telem.length - 1] ?? null;
      const waterLevelCm = latest
        ? Math.max(0, Math.round((node.baseline_depth_cm - latest.water_distance_cm) * 10) / 10)
        : 0;
      const peakDistance = forecasts.length
        ? Math.min(...forecasts.map((f) => f.predicted_water_distance_cm))
        : latest?.water_distance_cm ?? node.baseline_depth_cm;
      const peakForecastCm = Math.max(
        0,
        Math.round((node.baseline_depth_cm - peakDistance) * 10) / 10,
      );
      return {
        node,
        latest,
        forecasts,
        waterLevelCm,
        peakForecastCm,
        risk: riskFromLevel(waterLevelCm, node.baseline_depth_cm),
        forecastRisk: riskFromLevel(peakForecastCm, node.baseline_depth_cm),
      };
    });
  }, [nodesQuery.data, telemetryByNode, forecastsByNode]);

  return {
    statuses,
    telemetryByNode,
    gateways: gatewaysQuery.data ?? [],
    isLoading: nodesQuery.isLoading,
  };
}
