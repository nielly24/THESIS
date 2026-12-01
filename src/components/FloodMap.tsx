import { MapContainer, TileLayer, Circle, CircleMarker, Tooltip, useMap } from "react-leaflet";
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
  // Only refit when the actual set of node coordinates changes — not on every
  // telemetry refresh, which would yank the user's zoom/pan back.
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
      { padding: [60, 60], maxZoom: 14 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, map]);
  return null;
}


export function FloodMap({ statuses, selectedId, onSelect }: Props) {
  const center: [number, number] = statuses.length
    ? [statuses[0].node.latitude, statuses[0].node.longitude]
    : [14.65, 121.1];

  return (
    <MapContainer
      center={center}
      zoom={12}
      className="h-full w-full rounded-lg"
      zoomControl={true}
      attributionControl={true}
    >
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; OpenStreetMap'
      />
      <FitBounds statuses={statuses} />

      {statuses.map((s) => {
        const nowColor = riskColor[s.risk];
        const forecastColor = riskColor[s.forecastRisk];
        const forecastRadius = riskRadiusM[s.forecastRisk];
        const isSelected = s.node.node_id === selectedId;
        return (
          <div key={s.node.node_id}>
            {/* Forecast radius — translucent, expands with predicted risk */}
            <Circle
              center={[s.node.latitude, s.node.longitude]}
              radius={forecastRadius}
              pathOptions={{
                color: forecastColor,
                weight: 1.5,
                dashArray: "6 6",
                fillColor: forecastColor,
                fillOpacity: 0.12,
              }}
            />
            {/* Current status dot */}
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
                    Now: {riskLabel[s.risk]} · Forecast: {riskLabel[s.forecastRisk]}
                  </div>
                </div>
              </Tooltip>
            </CircleMarker>
          </div>
        );
      })}
    </MapContainer>
  );
}
