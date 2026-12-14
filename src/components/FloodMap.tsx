import {
  MapContainer,
  TileLayer,
  Circle,
  CircleMarker,
  Pane,
  Tooltip,
  useMap,
} from "react-leaflet";
import { Fragment, useEffect, useRef } from "react";
import type { NodeStatus } from "@/lib/types";
import { riskColor, riskLabel, riskRadiusM } from "@/lib/risk";

interface Props {
  statuses: NodeStatus[];
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
}

function toFiniteCoord(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function fmtCm(val: unknown): string {
  const num = toFiniteCoord(val);
  return num !== null ? num.toFixed(1) : "0.0";
}

function MapAnimationCleanup() {
  const map = useMap();
  useEffect(() => {
    return () => {
      try {
        map.stop();
      } catch {
        // Ignore if map container was already torn down
      }
    };
  }, [map]);
  return null;
}

function FitBounds({ statuses }: { statuses: NodeStatus[] }) {
  const map = useMap();
  const valid = statuses
    .map((s) => ({
      lat: toFiniteCoord(s.node.latitude),
      lng: toFiniteCoord(s.node.longitude),
      id: s.node.node_id,
    }))
    .filter((p): p is { lat: number; lng: number; id: string } => p.lat !== null && p.lng !== null);

  const signature = valid
    .map((p) => `${p.id}:${p.lat},${p.lng}`)
    .sort()
    .join("|");
  const lastSignature = useRef<string | null>(null);

  useEffect(() => {
    if (valid.length === 0) return;
    if (lastSignature.current === signature) return;
    lastSignature.current = signature;

    const lats = valid.map((p) => p.lat);
    const lngs = valid.map((p) => p.lng);

    map.stop();
    map.fitBounds(
      [
        [Math.min(...lats), Math.min(...lngs)],
        [Math.max(...lats), Math.max(...lngs)],
      ],
      { padding: [60, 60], maxZoom: 15, animate: false },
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
  const lastPannedRef = useRef<string | null>(null);

  const target = selectedId
    ? statuses.find((s) => s.node.node_id === selectedId)
    : undefined;
  const targetLat = toFiniteCoord(target?.node.latitude);
  const targetLng = toFiniteCoord(target?.node.longitude);

  useEffect(() => {
    if (!selectedId || targetLat === null || targetLng === null) {
      lastPannedRef.current = null;
      return;
    }

    const panKey = `${selectedId}:${targetLat},${targetLng}`;
    if (lastPannedRef.current === panKey) return;
    lastPannedRef.current = panKey;

    const currentZoom = Number.isFinite(map.getZoom()) ? map.getZoom() : 14;
    map.stop();
    map.setView([targetLat, targetLng], Math.max(currentZoom, 15), {
      animate: false,
    });
  }, [selectedId, targetLat, targetLng, map]);

  return null;
}

export function FloodMap({ statuses, selectedId, onSelect }: Props) {
  const validStatuses = statuses
    .map((s) => {
      const lat = toFiniteCoord(s.node.latitude);
      const lng = toFiniteCoord(s.node.longitude);
      return lat !== null && lng !== null ? { status: s, lat, lng } : null;
    })
    .filter(
      (item): item is { status: NodeStatus; lat: number; lng: number } =>
        item !== null,
    );

  const center: [number, number] =
    validStatuses.length > 0
      ? [validStatuses[0].lat, validStatuses[0].lng]
      : [17.6525, 121.7206];

  return (
    <MapContainer
      center={center}
      zoom={14}
      zoomAnimation={false}
      fadeAnimation={false}
      markerZoomAnimation={false}
      inertia={false}
      className="h-full w-full rounded-lg"
      zoomControl={true}
      attributionControl={true}
    >
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution="&copy; OpenStreetMap"
      />
      <MapAnimationCleanup />
      <FitBounds statuses={statuses} />
      <PanToSelected statuses={statuses} selectedId={selectedId} />

      {/* 1. Background forecast radius rings — non-interactive so they never block pin taps */}
      <Pane name="forecast-rings" style={{ zIndex: 410, pointerEvents: "none" }}>
        {validStatuses.map(({ status: s, lat, lng }) => {
          const forecastColor = riskColor[s.forecastRisk] ?? riskColor.safe;
          const forecastRadius = riskRadiusM[s.forecastRisk] ?? 80;
          return (
            <Circle
              key={`ring-${s.node.node_id}`}
              center={[lat, lng]}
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
        {validStatuses.map(({ status: s, lat, lng }) => {
          const nowColor = riskColor[s.risk] ?? riskColor.safe;
          const isSelected = s.node.node_id === selectedId;
          return (
            <Fragment key={`pin-${s.node.node_id}`}>
              {/* Wide invisible tap target (22px radius) for effortless mobile thumb clicks */}
              <CircleMarker
                center={[lat, lng]}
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
                center={[lat, lng]}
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
                      {fmtCm(s.waterLevelCm)} cm · {riskLabel[s.risk] ?? "Safe"}
                    </div>
                  </div>
                </Tooltip>
              </CircleMarker>
            </Fragment>
          );
        })}
      </Pane>
    </MapContainer>
  );
}