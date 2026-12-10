import {
  MapContainer,
  TileLayer,
  Circle,
  CircleMarker,
  Pane,
  Tooltip,
  useMap,
} from "react-leaflet";
import { useEffect, useRef } from "react";
import type { NodeStatus } from "@/lib/types";
import { riskColor, riskLabel, riskRadiusM } from "@/lib/risk";

interface Props {
  statuses: NodeStatus[];
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
}

function FitBounds({ statuses }: { statuses: NodeStatus[] }) {
  const map = useMap();
  const signature = statuses
    .map((s) => `${s.node.node_id}:${s.node.latitude},${s.node.longitude}`)
    .sort()
    .join("|");
  const lastSignature = useRef<string | null>(null);

  useEffect(() => {
    if (statuses.length === 0) return;
    if (lastSignature.current === signature) return;
    lastSignature.current = signature;
    const lats = statuses.map((s) => s.node.latitude);
    const lngs = statuses.map((s) => s.node.longitude);
    map.fitBounds(
      [
        [Math.min(...lats), Math.min(...lngs)],
        [Math.max(...lats), Math.max(...lngs)],
      ],
      { padding: [60, 60], maxZoom: 15 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, map]);
  return null;
}

function PanToSelected({
  statuses,
  selectedId,
}: {
  statuses: NodeStatus[];
  selectedId: string | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (!selectedId) return;
    const target = statuses.find((s) => s.node.node_id === selectedId);
    if (!target) return;

    map.flyTo([target.node.latitude, target.node.longitude], Math.max(map.getZoom(), 15), {
      duration: 0.45,
    });
  }, [selectedId, statuses, map]);

  return null;
}

export function FloodMap({ statuses, selectedId, onSelect }: Props) {
  const center: [number, number] = statuses.length
    ? [statuses[0].node.latitude, statuses[0].node.longitude]
    : [17.6525, 121.7206];

  return (
    <MapContainer
      center={center}
      zoom={14}
      className="h-full w-full rounded-lg"
      zoomControl={true}
      attributionControl={true}
    >
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution="&copy; OpenStreetMap"
      />
      <FitBounds statuses={statuses} />
      <PanToSelected statuses={statuses} selectedId={selectedId} />

      {/* 1. Background forecast radius rings — non-interactive so they never block pin taps */}
      <Pane name="forecast-rings" style={{ zIndex: 410, pointerEvents: "none" }}>
        {statuses.map((s) => {
          const forecastColor = riskColor[s.forecastRisk];
          const forecastRadius = riskRadiusM[s.forecastRisk];
          return (
            <Circle
              key={`ring-${s.node.node_id}`}
              center={[s.node.latitude, s.node.longitude]}
              radius={forecastRadius}
              interactive={false}
              pathOptions={{
                color: forecastColor,
                weight: 1.5,
                dashArray: "6 6",
                fillColor: forecastColor,
                fillOpacity: 0.12,
              }}
            />
          );
        })}
      </Pane>

      {/* 2. Foreground node pins — always rendered above all radius rings */}
      <Pane name="node-pins" style={{ zIndex: 620 }}>
        {statuses.map((s) => {
          const nowColor = riskColor[s.risk];
          const isSelected = s.node.node_id === selectedId;
          return (
            <span key={`pin-${s.node.node_id}`}>
              {/* Wide invisible tap target (22px radius) for effortless mobile thumb clicks */}
              <CircleMarker
                center={[s.node.latitude, s.node.longitude]}
                radius={22}
                pathOptions={{
                  stroke: false,
                  fillColor: nowColor,
                  fillOpacity: isSelected ? 0.2 : 0,
                }}
                eventHandlers={{ click: () => onSelect(s.node.node_id) }}
              />

              {/* Visible status dot */}
              <CircleMarker
                center={[s.node.latitude, s.node.longitude]}
                radius={isSelected ? 11 : 8}
                pathOptions={{
                  color: "oklch(0.98 0 0)",
                  weight: isSelected ? 2.5 : 1.5,
                  fillColor: nowColor,
                  fillOpacity: 1,
                }}
                eventHandlers={{ click: () => onSelect(s.node.node_id) }}
              >
                <Tooltip direction="top" offset={[0, -8]} opacity={1}>
                  <div className="font-sans text-xs">
                    <div className="font-semibold">{s.node.location_name}</div>
                    <div className="text-muted-foreground">
                      {s.waterLevelCm.toFixed(1)} cm · {riskLabel[s.risk]}
                    </div>
                  </div>
                </Tooltip>
              </CircleMarker>
            </span>
          );
        })}
      </Pane>
    </MapContainer>
  );
}