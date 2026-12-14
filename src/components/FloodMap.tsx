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

function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    typeof lng === "number" &&
    Number.isFinite(lng)
  );
}

function fmtCm(val: unknown): string {
  return typeof val === "number" && Number.isFinite(val) ? val.toFixed(1) : "0.0";
}

function MapAnimationCleanup() {
  const map = useMap();
  useEffect(() => {
    return () => {
      map.stop();
    };
  }, [map]);
  return null;
}

function FitBounds({ statuses }: { statuses: NodeStatus[] }) {
  const map = useMap();
  const valid = statuses.filter((s) =>
    isValidCoord(s.node.latitude, s.node.longitude),
  );
  const signature = valid
    .map((s) => `${s.node.node_id}:${s.node.latitude},${s.node.longitude}`)
    .sort()
    .join("|");
  const lastSignature = useRef<string | null>(null);

  useEffect(() => {
    if (valid.length === 0) return;
    if (lastSignature.current === signature) return;
    lastSignature.current = signature;

    const lats = valid.map((s) => s.node.latitude);
    const lngs = valid.map((s) => s.node.longitude);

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
  const targetLat = target?.node.latitude;
  const targetLng = target?.node.longitude;

  useEffect(() => {
    if (!selectedId || !isValidCoord(targetLat, targetLng)) {
      lastPannedRef.current = null;
      return;
    }

    const panKey = `${selectedId}:${targetLat},${targetLng}`;
    if (lastPannedRef.current === panKey) return;
    lastPannedRef.current = panKey;

    map.stop();
    map.flyTo([targetLat, targetLng], Math.max(map.getZoom(), 15), {
      duration: 0.45,
    });

    return () => {
      map.stop();
    };
  }, [selectedId, targetLat, targetLng, map]);

  return null;
}

export function FloodMap({ statuses, selectedId, onSelect }: Props) {
  const validStatuses = statuses.filter((s) =>
    isValidCoord(s.node.latitude, s.node.longitude),
  );

  const center: [number, number] =
    validStatuses.length > 0
      ? [validStatuses[0].node.latitude, validStatuses[0].node.longitude]
      : [17.6525, 121.7206];

  return (
    <MapContainer
      center={center}
      zoom={14}
      zoomAnimation={false}
      className="h-full w-full rounded-lg"
      zoomControl={true}
      attributionControl={true}
    >
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution="&copy; OpenStreetMap"
      />
      <MapAnimationCleanup />
      <FitBounds statuses={validStatuses} />
      <PanToSelected statuses={validStatuses} selectedId={selectedId} />

      {/* 1. Background forecast radius rings — non-interactive so they never block pin taps */}
      <Pane name="forecast-rings" style={{ zIndex: 410, pointerEvents: "none" }}>
        {validStatuses.map((s) => {
          const forecastColor = riskColor[s.forecastRisk] ?? riskColor.safe;
          const forecastRadius = riskRadiusM[s.forecastRisk] ?? 80;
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
        {validStatuses.map((s) => {
          const nowColor = riskColor[s.risk] ?? riskColor.safe;
          const isSelected = s.node.node_id === selectedId;
          return (
            <Fragment key={`pin-${s.node.node_id}`}>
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