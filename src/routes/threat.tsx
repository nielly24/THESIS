import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AppShell } from "@/components/AppShell";
import { StreetSpatialCard } from "@/components/StreetSpatialCard";
import { useNodeStatuses } from "@/hooks/useNodeStatuses";
import { api, hasRealTelemetry } from "@/lib/api";
import { getBuntunStatus, type BuntunLiveResult } from "@/lib/buntun.functions";
import {
  getPagasaFloodAdvisory,
  type PagasaAdvisoryResult,
} from "@/lib/pagasaAdvisory.functions";
import { getPagasaSignal, type PagasaLiveResult } from "@/lib/pagasa.functions";
import { riskColor } from "@/lib/risk";
import {
  computeThreatIndex,
  fetchNoahStatus,
  fetchOpenMeteoRain,
  fetchPagasaSignal,
  SIREN_THRESHOLD,
  threatBand,
  type NoahStatus,
  type RainReading,
  type ThreatBreakdown,
} from "@/lib/threat";

export const Route = createFileRoute("/threat")({
  head: () => ({
    meta: [
      { title: "HydroCast — Flood Threat Index" },
      {
        name: "description",
        content:
          "Live weighted flood threat index for Tuguegarao City: Open-Meteo rainfall, PAGASA General Flood Advisories, PAGASA typhoon signals, and local ESP32 water-level ground truth.",
      },
      { property: "og:title", content: "HydroCast — Flood Threat Index" },
      {
        property: "og:description",
        content:
          "Live weighted flood threat index for Tuguegarao City, combining Open-Meteo, PAGASA Flood Advisories, PAGASA Typhoon Signals, and local ESP32 sensor data.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ThreatPage,
});

interface Source<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}
const idle = <T,>(): Source<T> => ({ data: null, error: null, loading: true });

const REFRESH_MS = 5 * 60_000;

function fmtNum(val: unknown, digits = 2, fallback = "0.00"): string {
  return typeof val === "number" && Number.isFinite(val)
    ? val.toFixed(digits)
    : fallback;
}

function getPacketTimestamp(point: unknown): string | null {
  if (!point || typeof point !== "object") return null;
  const rec = point as Record<string, unknown>;
  for (const key of ["timestamp", "recorded_at", "created_at"]) {
    if (typeof rec[key] === "string" && rec[key]) return rec[key];
  }
  return null;
}

function ThreatPage() {
  const getPagasaSignalFn = useServerFn(getPagasaSignal);
  const getPagasaAdvisoryFn = useServerFn(getPagasaFloodAdvisory);
  const getBuntunStatusFn = useServerFn(getBuntunStatus);

  const nodesQuery = useQuery({ queryKey: ["nodes"], queryFn: api.listNodes });
  const { statuses } = useNodeStatuses();

  const [rain, setRain] = useState<Source<RainReading>>(idle);
  const [advisory, setAdvisory] = useState<Source<NoahStatus>>(idle);
  const [advisoryLive, setAdvisoryLive] = useState<PagasaAdvisoryResult | null>(null);
  const [signal, setSignal] = useState<Source<number>>(idle);
  const [pagasaLive, setPagasaLive] = useState<PagasaLiveResult | null>(null);
  const [buntunLive, setBuntunLive] = useState<BuntunLiveResult | null>(null);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);

  // Track consecutive packet timestamps per node to compute rate-of-rise (cm/min)
  const prevPacketsRef = useRef<Record<string, { depthCm: number; recordedAtMs: number }>>({});
  const [riseRateCmPerMin, setRiseRateCmPerMin] = useState(0);

  // Pull peak live sensor depth (in meters) only from nodes with real Supabase packets
  const activeStatuses = statuses.filter((s) => hasRealTelemetry(s.node.node_id));
  const peakNode = activeStatuses.reduce<(typeof activeStatuses)[number] | null>(
    (max, cur) =>
      !max || (cur.waterLevelCm ?? 0) > (max.waterLevelCm ?? 0) ? cur : max,
    null,
  );
  const peakCm =
    typeof peakNode?.waterLevelCm === "number" && Number.isFinite(peakNode.waterLevelCm)
      ? peakNode.waterLevelCm
      : 0;
  const depthM = Number((peakCm / 100).toFixed(2));
  const latestRecordedAt = getPacketTimestamp(peakNode?.latest);

  useEffect(() => {
    if (!peakNode || !latestRecordedAt) {
      setRiseRateCmPerMin(0);
      return;
    }

    const nodeId = peakNode.node.node_id;
    const currentDepthCm = peakCm;
    const currentMs = Date.parse(latestRecordedAt);
    if (Number.isNaN(currentMs)) return;

    const prev = prevPacketsRef.current[nodeId];
    if (!prev) {
      prevPacketsRef.current[nodeId] = { depthCm: currentDepthCm, recordedAtMs: currentMs };
      return;
    }

    if (currentMs > prev.recordedAtMs) {
      const elapsedMin = (currentMs - prev.recordedAtMs) / 60_000;
      if (elapsedMin > 0 && elapsedMin <= 30) {
        const rate = (currentDepthCm - prev.depthCm) / elapsedMin;
        setRiseRateCmPerMin(Number.isFinite(rate) ? Number(rate.toFixed(2)) : 0);
      } else {
        setRiseRateCmPerMin(0);
      }
      prevPacketsRef.current[nodeId] = { depthCm: currentDepthCm, recordedAtMs: currentMs };
    }
  }, [peakNode, peakCm, latestRecordedAt]);

  const load = useCallback(() => {
    fetchOpenMeteoRain()
      .then((d) => setRain({ data: d, error: null, loading: false }))
      .catch((e: unknown) =>
        setRain((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) })),
      );

    getBuntunStatusFn()
      .then((live: BuntunLiveResult) => setBuntunLive(live))
      .catch(() => null);

    getPagasaAdvisoryFn()
      .then((live: PagasaAdvisoryResult) => {
        setAdvisoryLive(live);
        if (live.ok) {
          setAdvisory({ data: live.status, error: null, loading: false });
          return null;
        }
        return fetchNoahStatus().then((mock) =>
          setAdvisory({ data: mock, error: null, loading: false }),
        );
      })
      .catch(() =>
        fetchNoahStatus()
          .then((mock) => setAdvisory({ data: mock, error: null, loading: false }))
          .catch((e: unknown) =>
            setAdvisory((s) => ({
              ...s,
              loading: false,
              error: e instanceof Error ? e.message : String(e),
            })),
          ),
      );

    getPagasaSignalFn()
      .then((live: PagasaLiveResult) => {
        setPagasaLive(live);
        if (live.ok) {
          setSignal({ data: live.signal, error: null, loading: false });
          return null;
        }
        return fetchPagasaSignal().then((mock) =>
          setSignal({ data: mock, error: null, loading: false }),
        );
      })
      .catch(() =>
        fetchPagasaSignal()
          .then((mock) => setSignal({ data: mock, error: null, loading: false }))
          .catch((e: unknown) =>
            setSignal((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) })),
          ),
      );

    setSyncedAt(new Date());
  }, [getPagasaSignalFn, getPagasaAdvisoryFn, getBuntunStatusFn]);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const breakdown = computeThreatIndex({
    rainMaxPct: rain.data?.maxNext3 ?? 0,
    noah: advisory.data ?? "NORMAL",
    pagasaSignal: signal.data ?? 0,
    depthM,
    riseRateCmPerMin,
  });
  const total = breakdown.total;
  const band = threatBand(total);
  const sirenArmed = total >= SIREN_THRESHOLD;

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden">
      <AppShell />
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3.5 px-3.5 py-4 sm:gap-4 sm:px-6 sm:py-5">
        {/* Header */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
          <div>
            <h1 className="font-display text-lg font-semibold tracking-tight sm:text-xl">
              Flood Risk &amp; Threat Index — Tuguegarao City
            </h1>
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground sm:text-[10px] sm:tracking-[0.18em]">
              Elevation · Rain 30% · Flood Adv. 15% · Typhoon Signal 15% · Sensor 40% (Override ≥ 30 cm)
            </p>
          </div>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            {syncedAt && (
              <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Synced {syncedAt.toLocaleTimeString("en-PH", { hour12: false })}
              </span>
            )}
            {sirenArmed ? (
              <div className="siren-flash flex items-center gap-2 rounded-full border-2 border-risk-critical bg-risk-critical/15 px-4 py-1.5 font-mono text-xs font-bold tracking-widest text-risk-critical sm:px-4.5 sm:py-2 sm:text-sm">
                <span className="inline-block h-2 w-2 rounded-full bg-risk-critical" />
                ALERT ACTIVE
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-full border-2 border-border bg-panel px-4 py-1.5 font-mono text-[11px] tracking-widest text-muted-foreground sm:px-4.5 sm:py-2 sm:text-xs">
                <span className="inline-block h-2 w-2 rounded-full bg-risk-safe" />
                ALL CLEAR
              </div>
            )}
          </div>
        </div>

        {/* 1. PRIMARY: Street-Level Buntun-to-Node Spatial Analysis & River Charts */}
        <StreetSpatialCard
          nodes={nodesQuery.data ?? []}
          buntun={buntunLive}
          localRainMax3Pct={rain.data?.maxNext3 ?? 0}
          noahStatus={advisory.data ?? "NORMAL"}
          pagasaSignal={signal.data ?? 0}
          sensorDepthM={depthM}
        />

        {/* 2. SECONDARY: Compact Threat Gauge + Live ESP32 Telemetry */}
        <div className="grid grid-cols-1 gap-3.5 sm:gap-4 lg:grid-cols-2">
          <ThreatGauge
            total={total}
            label={band.label}
            color={band.color}
            flash={band.flash}
            overrideReason={breakdown.overrideReason}
          />
          <HardwareCard
            depthM={depthM}
            riseRateCmPerMin={riseRateCmPerMin}
            score={breakdown.hardware}
            overrideActive={Boolean(breakdown.overrideReason)}
            nodeId={peakNode?.node.node_id ?? null}
            locationName={peakNode?.node.location_name ?? null}
            recordedAt={latestRecordedAt}
            batteryVoltage={peakNode?.latest?.battery_voltage ?? null}
          />
        </div>

        {/* 3. SUPPORTING: External Feeds (PAGASA Flood Advisory, PAGASA Typhoon Signal, Open-Meteo) */}
        <div className="grid grid-cols-1 gap-3.5 sm:gap-4 md:grid-cols-3">
          <PagasaAdvisoryCard state={advisory} score={breakdown.noah} live={advisoryLive} />
          <PagasaCard state={signal} score={breakdown.pagasa} live={pagasaLive} />
          <RainCard state={rain} score={breakdown.rain} />
        </div>

        {/* 4. Score Breakdown */}
        <BreakdownPanel breakdown={breakdown} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Compact Threat Gauge                                                */
/* ------------------------------------------------------------------ */

const CX = 160;
const CY = 158;
const R = 128;
const ARC_LEN = Math.PI * R;
const TICKS = [0, 25, 50, 75, 100];

function polar(angleDeg: number, r: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: CX + r * Math.cos(rad), y: CY - r * Math.sin(rad) };
}

function ThreatGauge({
  total,
  label,
  color,
  flash,
  overrideReason,
}: {
  total: number;
  label: string;
  color: string;
  flash: boolean;
  overrideReason: string | null;
}) {
  const arcPath = `M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`;
  const angle = 180 - (total / 100) * 180;
  const needle = polar(angle, R - 26);

  return (
    <div className="panel bouncy flex flex-col items-center justify-between p-4 sm:p-5">
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold tracking-tight">
          City-Wide Flood Risk Score
        </h2>
        {overrideReason ? (
          <span
            className="rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
            style={{
              color: "var(--color-risk-critical)",
              borderColor: "var(--color-risk-critical)",
              background: "color-mix(in oklch, var(--color-risk-critical) 14%, transparent)",
            }}
          >
            Sensor Override Active
          </span>
        ) : (
          <span className="rounded-full border border-border bg-panel-elevated px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Weighted · 0–100
          </span>
        )}
      </div>
      <svg
        viewBox="0 0 320 190"
        className="my-1.5 w-full max-w-[260px] sm:max-w-[280px]"
        role="img"
        aria-label={`Threat index ${total} percent, ${label}`}
      >
        <line
          x1={CX - R - 14}
          y1={CY}
          x2={CX + R + 14}
          y2={CY}
          stroke="var(--color-grid-line)"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
        <path
          d={arcPath}
          fill="none"
          stroke="var(--color-grid-line)"
          strokeWidth={18}
          strokeLinecap="round"
        />
        <path
          d={arcPath}
          fill="none"
          stroke={color}
          strokeWidth={18}
          strokeLinecap="round"
          strokeDasharray={`${(total / 100) * ARC_LEN} ${ARC_LEN}`}
          className={flash ? "siren-flash" : undefined}
        />
        {TICKS.map((v) => {
          const a = 180 - (v / 100) * 180;
          const o = polar(a, R + 9);
          const i = polar(a, R + 16);
          const lp = polar(a, R + 29);
          return (
            <g key={v}>
              <line
                x1={o.x}
                y1={o.y}
                x2={i.x}
                y2={i.y}
                stroke="var(--color-grid-line)"
                strokeWidth={2}
                strokeLinecap="round"
              />
              <text
                x={lp.x}
                y={lp.y + 4}
                textAnchor="middle"
                fill="var(--color-muted-foreground)"
                style={{ fontSize: 10, fontFamily: "var(--font-mono)" }}
              >
                {v}
              </text>
            </g>
          );
        })}
        <line
          x1={CX}
          y1={CY}
          x2={needle.x}
          y2={needle.y}
          stroke="var(--color-foreground)"
          strokeWidth={3.5}
          strokeLinecap="round"
        />
        <circle
          cx={CX}
          cy={CY}
          r={8}
          fill="var(--color-panel-elevated)"
          stroke="var(--color-border)"
          strokeWidth={2}
        />
        <text
          x={CX}
          y={CY - 46}
          textAnchor="middle"
          fill="var(--color-foreground)"
          style={{ fontSize: 44, fontWeight: 700, fontFamily: "var(--font-display)" }}
        >
          {total}
          <tspan style={{ fontSize: 18, fill: "var(--color-muted-foreground)" }}>%</tspan>
        </text>
        <text
          x={CX}
          y={CY - 18}
          textAnchor="middle"
          fill={color}
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: "0.22em",
            fontFamily: "var(--font-mono)",
          }}
        >
          {label}
        </text>
      </svg>

      {overrideReason && (
        <div
          className="mb-2.5 w-full rounded-xl border px-3 py-1.5 text-center font-mono text-[10.5px] font-semibold"
          style={{
            color: "var(--color-risk-critical)",
            borderColor: "color-mix(in oklch, var(--color-risk-critical) 45%, transparent)",
            background: "color-mix(in oklch, var(--color-risk-critical) 10%, transparent)",
          }}
        >
          Override: {overrideReason}
        </div>
      )}

      <div className="grid w-full grid-cols-2 gap-1.5 border-t border-border pt-3 text-center font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground sm:grid-cols-4 sm:gap-2">
        <span style={{ color: "var(--color-risk-safe)" }}>0–30 Low</span>
        <span style={{ color: "var(--color-risk-watch)" }}>31–70 Elevated</span>
        <span style={{ color: "var(--color-risk-danger)" }}>71–99 High</span>
        <span style={{ color: "var(--color-risk-critical)" }}>100 Critical</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Live Hardware Ground-Truth Card                                     */
/* ------------------------------------------------------------------ */

function HardwareCard({
  depthM,
  riseRateCmPerMin,
  score,
  overrideActive,
  nodeId,
  locationName,
  recordedAt,
  batteryVoltage,
}: {
  depthM: number;
  riseRateCmPerMin: number;
  score: number;
  overrideActive: boolean;
  nodeId: string | null;
  locationName: string | null;
  recordedAt: string | null;
  batteryVoltage: number | null;
}) {
  const isLive = Boolean(nodeId);

  return (
    <div className="panel bouncy flex flex-col justify-between p-4 sm:p-5">
      <CardHeader
        title="Street Water Depth Sensor"
        badge={isLive ? `Live · ${nodeId}` : "Dry baseline"}
        weight={overrideActive ? "OVERRIDE" : "40%"}
      />
      <div className="mt-3 flex items-end justify-between">
        <div className="flex items-baseline gap-2.5">
          <div className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            {fmtNum(depthM, 2)}
            <span className="ml-1 font-sans text-sm font-semibold text-muted-foreground">m</span>
          </div>
          {riseRateCmPerMin > 0 && (
            <span className="rounded-full border border-risk-watch/40 bg-risk-watch/15 px-2 py-0.5 font-mono text-[10px] font-bold text-risk-watch">
              +{fmtNum(riseRateCmPerMin, 1, "0.0")} cm/min
            </span>
          )}
        </div>
        <div className="text-right">
          <div
            className="font-display text-lg font-semibold sm:text-xl"
            style={{ color: "var(--color-primary)" }}
          >
            {Math.round(score)}
            <span className="font-sans text-xs font-semibold text-muted-foreground"> / 40 pts</span>
          </div>
        </div>
      </div>

      <div className="panel-elevated my-3 grid grid-cols-2 gap-2 p-3 font-mono text-xs">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Active Node
          </div>
          <div className="mt-0.5 truncate text-foreground">
            {isLive ? `${nodeId}${locationName ? ` · ${locationName}` : ""}` : "No live packets yet"}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Last Packet
          </div>
          <div className="mt-0.5 text-foreground">
            {recordedAt
              ? new Date(recordedAt).toLocaleTimeString("en-PH", { hour12: false })
              : "—"}
            {typeof batteryVoltage === "number" && Number.isFinite(batteryVoltage)
              ? ` · ${batteryVoltage.toFixed(2)}V`
              : ""}
          </div>
        </div>
      </div>

      <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
        Streams real-time road water depth from LoRa street sensors — automatically overrides the weighted score to High (≥ 30 cm) or Critical (≥ 50 cm) if a street floods on its own.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* API evidence cards                                                  */
/* ------------------------------------------------------------------ */

function CardHeader({ title, badge, weight }: { title: string; badge: string; weight: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <h3 className="font-display text-base font-semibold tracking-tight">{title}</h3>
        <span className="rounded-full border border-border bg-panel-elevated px-2.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
          {badge}
        </span>
      </div>
      <span
        className="rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider"
        style={{
          color: "var(--color-primary)",
          background: "color-mix(in oklch, var(--color-primary) 12%, transparent)",
        }}
      >
        {weight}
      </span>
    </div>
  );
}

function ErrorNote({ error }: { error: string }) {
  return <p className="mt-4 text-xs text-risk-critical">Feed unavailable: {error}</p>;
}

const ADVISORY_COLOR: Record<NoahStatus, string> = {
  NORMAL: "var(--color-risk-safe)",
  WARNING: "var(--color-risk-watch)",
  CRITICAL: "var(--color-risk-critical)",
};

function formatAdvisoryNote(live: PagasaAdvisoryResult | null): string {
  if (!live?.ok) return "Baseline normal — no active advisory";

  const raw = live as unknown as Record<string, unknown>;
  if (typeof raw.basinNote === "string" && raw.basinNote.trim().length > 0) {
    return typeof raw.bulletinTitle === "string" && raw.bulletinTitle.trim().length > 0
      ? `${raw.bulletinTitle} · ${raw.basinNote}`
      : raw.basinNote;
  }

  if (Array.isArray(raw.advisories)) {
    const list = raw.advisories as Array<{ subtype?: string | null }>;
    if (list.length > 0) {
      return `${list.length} active flood advisor${list.length === 1 ? "y" : "ies"} · ${list[0]?.subtype ?? "General Flood Advisory"}`;
    }
  }

  return "No active flood advisory for Cagayan / Region II";
}

function PagasaAdvisoryCard({
  state,
  score,
  live,
}: {
  state: Source<NoahStatus>;
  score: number;
  live: PagasaAdvisoryResult | null;
}) {
  const liveOk = live?.ok ?? false;
  const note = formatAdvisoryNote(live);

  return (
    <div className="panel bouncy flex flex-col justify-between p-4 sm:p-5">
      <div>
        <CardHeader
          title="PAGASA Flood Advisory"
          badge={liveOk ? "Live advisory" : "Regional status"}
          weight="15%"
        />
        {state.loading && !state.data ? (
          <div className="mt-4 font-display text-2xl text-muted-foreground">Syncing…</div>
        ) : state.error ? (
          <ErrorNote error={state.error} />
        ) : (
          <>
            <div className="mt-3.5 flex items-center gap-2.5 sm:mt-4">
              <span
                className="h-3 w-3 rounded-full"
                style={{ background: ADVISORY_COLOR[state.data!] }}
              />
              <span
                className="font-display text-xl font-semibold tracking-tight sm:text-2xl"
                style={{ color: ADVISORY_COLOR[state.data!] }}
              >
                {state.data}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              PAGASA General Flood Advisory · Cagayan Valley
            </p>
          </>
        )}
      </div>
      {!state.error && state.data && <ScoreFooter score={score} max={15} note={note} />}
    </div>
  );
}

function PagasaCard({
  state,
  score,
  live,
}: {
  state: Source<number>;
  score: number;
  live: PagasaLiveResult | null;
}) {
  const signal = typeof state.data === "number" && Number.isFinite(state.data) ? state.data : 0;
  const level = (["safe", "watch", "warn", "danger", "critical"] as const)[Math.min(signal, 4)];
  const color = riskColor[level];
  const liveOk = live?.ok ?? false;
  const note = liveOk
    ? `Live bulletin · ${live!.cycloneName ?? "—"} · ${live!.isFinal ? "final advisory" : "active"}`
    : "Baseline normal — no active typhoon signal";
  return (
    <div className="panel bouncy flex flex-col justify-between p-4 sm:p-5">
      <div>
        <CardHeader
          title="PAGASA Typhoon Signal"
          badge={liveOk ? "Live bulletin" : "Typhoon signal"}
          weight="15%"
        />
        {state.loading && !state.data ? (
          <div className="mt-4 font-display text-2xl text-muted-foreground">Syncing…</div>
        ) : state.error ? (
          <ErrorNote error={state.error} />
        ) : (
          <>
            <div className="mt-3.5 flex items-center gap-2.5 sm:mt-4">
              <span className="h-3 w-3 rounded-full" style={{ background: color }} />
              <span
                className="font-display text-xl font-semibold tracking-tight sm:text-2xl"
                style={{ color }}
              >
                {signal > 0 ? `SIGNAL №${signal}` : "NO SIGNAL"}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Latest public typhoon bulletin</p>
          </>
        )}
      </div>
      {!state.error && state.data !== null && <ScoreFooter score={score} max={15} note={note} />}
    </div>
  );
}

function RainCard({ state, score }: { state: Source<RainReading>; score: number }) {
  const data = state.data;
  return (
    <div className="panel bouncy flex flex-col justify-between p-4 sm:p-5">
      <div>
        <CardHeader title="Open-Meteo" badge="Live rainfall" weight="30%" />
        {state.loading && !data ? (
          <div className="mt-4 font-display text-2xl text-muted-foreground">Syncing…</div>
        ) : state.error ? (
          <ErrorNote error={state.error} />
        ) : (
          data && (
            <>
              <div className="mt-4 grid h-20 grid-cols-3 items-end gap-3 sm:h-24">
                {data.next3.map((h, i) => (
                  <div key={i} className="flex h-full flex-col items-center justify-end gap-1">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {h.probability}%
                    </span>
                    <div
                      className="w-full rounded-t-xl transition-all duration-500"
                      style={{
                        height: `${Math.max(8, h.probability)}%`,
                        background: "var(--color-primary)",
                        opacity: 0.85,
                      }}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-3 font-mono text-[10px] text-muted-foreground">
                {data.next3.map((h, i) => (
                  <span key={i} className="text-center">
                    {h.hour}
                  </span>
                ))}
              </div>
            </>
          )
        )}
      </div>
      {data && (
        <ScoreFooter
          score={score}
          max={30}
          note={`Max next 3h: ${data.maxNext3}% precipitation probability`}
        />
      )}
    </div>
  );
}

function ScoreFooter({ score, max, note }: { score: number; max: number; note: string }) {
  return (
    <div className="mt-3.5 border-t border-border pt-3 sm:mt-4">
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-xs font-semibold">
          {score}
          <span className="text-muted-foreground"> / {max} pts</span>
        </span>
      </div>
      <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{note}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Breakdown                                                           */
/* ------------------------------------------------------------------ */

function BreakdownPanel({ breakdown }: { breakdown: ThreatBreakdown }) {
  const rows = [
    { label: "Open-Meteo rain probability", weight: 30, score: breakdown.rain },
    { label: "PAGASA flood advisory", weight: 15, score: breakdown.noah },
    { label: "PAGASA typhoon signal", weight: 15, score: breakdown.pagasa },
    { label: "ESP32 water depth", weight: 40, score: breakdown.hardware },
  ];
  return (
    <div className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-base font-semibold tracking-tight">
          Weighted risk breakdown
        </h3>
        <span className="rounded-full border border-border bg-panel-elevated px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          {breakdown.overrideReason
            ? `Weighted ${breakdown.weightedTotal}% → Floor ${breakdown.total}%`
            : "Deterministic · 100 pts total"}
        </span>
      </div>
      <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:mt-4 sm:grid-cols-2 sm:gap-3 lg:grid-cols-4">
        {rows.map((r) => (
          <div key={r.label} className="panel-elevated bouncy p-3.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              {r.label}
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="font-display text-xl font-semibold">{r.score}</span>
              <span className="font-mono text-[11px] text-muted-foreground">/ {r.weight}</span>
            </div>
            <div
              className="mt-2.5 h-2 overflow-hidden rounded-full"
              style={{ background: "var(--color-grid-line)" }}
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${(r.score / r.weight) * 100}%`,
                  background: "var(--color-primary)",
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}