import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  createFloodObservation,
  listFloodObservations,
  updateFloodObservationStatus,
} from "@/lib/spatial.functions";
import {
  computeNodeTrigger,
  type FloodObservation,
  type FloodType,
  type ObservationConfidence,
  type ObservationSource,
} from "@/lib/triggers";

export interface AdminNodeOption {
  node_id: string;
  location_name: string;
}

interface FloodTriggerAdminProps {
  nodes: AdminNodeOption[];
  buntunCurrentM?: number;
  currentAdminLabel?: string;
}

export function FloodTriggerAdmin({
  nodes,
  buntunCurrentM = 3.8,
  currentAdminLabel = "Admin",
}: FloodTriggerAdminProps) {
  const listObsFn = useServerFn(listFloodObservations);
  const createObsFn = useServerFn(createFloodObservation);
  const updateStatusFn = useServerFn(updateFloodObservationStatus);

  const [observations, setObservations] = useState<FloodObservation[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(nodes[0]?.node_id ?? "");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Form state
  const [stageInput, setStageInput] = useState("7.50");
  const [observedDate, setObservedDate] = useState("2020-11-13");
  const [eventName, setEventName] = useState("Typhoon Ulysses (2020)");
  const [source, setSource] = useState<ObservationSource>("bdrrmc");
  const [floodType, setFloodType] = useState<FloodType>("river_overflow");
  const [confidence, setConfidence] = useState<ObservationConfidence>("high");
  const [depthCm, setDepthCm] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!selectedNodeId && nodes[0]?.node_id) {
      setSelectedNodeId(nodes[0].node_id);
    }
  }, [nodes, selectedNodeId]);

  async function refresh() {
    setLoading(true);
    try {
      const rows = await listObsFn();
      setObservations(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load observations.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const currentTrigger = useMemo(
    () => computeNodeTrigger(selectedNodeId, observations),
    [selectedNodeId, observations],
  );

  // Live Before-Save Margin Preview
  const previewTrigger = useMemo(() => {
    const parsedStage = Number(stageInput);
    if (!selectedNodeId || Number.isNaN(parsedStage)) return currentTrigger;

    const synthetic: FloodObservation = {
      id: "preview",
      node_id: selectedNodeId,
      buntun_stage_m: parsedStage,
      observed_date: observedDate,
      event_name: eventName || "New observation",
      source,
      flood_type: floodType,
      depth_cm: depthCm ? Number(depthCm) : null,
      confidence,
      status: "active",
      notes: notes || null,
      entered_by: currentAdminLabel,
      entered_at: new Date().toISOString(),
    };

    return computeNodeTrigger(selectedNodeId, [synthetic, ...observations]);
  }, [
    selectedNodeId,
    stageInput,
    observedDate,
    eventName,
    source,
    floodType,
    confidence,
    depthCm,
    notes,
    currentAdminLabel,
    observations,
    currentTrigger,
  ]);

  const pendingQueue = observations.filter(
    (o) => o.node_id === selectedNodeId && o.status === "pending",
  );
  const nodeHistory = observations.filter((o) => o.node_id === selectedNodeId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsedStage = Number(stageInput);
    if (Number.isNaN(parsedStage) || parsedStage < 1.0 || parsedStage > 20.0) {
      setError("Buntun stage must be between 1.00 m and 20.00 m.");
      return;
    }
    if (!eventName.trim()) {
      setError("Please enter the flood event or reference name.");
      return;
    }

    setSaving(true);
    try {
      await createObsFn({
        data: {
          node_id: selectedNodeId,
          buntun_stage_m: parsedStage,
          observed_date: observedDate,
          event_name: eventName,
          source,
          flood_type: floodType,
          depth_cm: depthCm ? Number(depthCm) : null,
          confidence,
          status: "active",
          notes,
          entered_by: currentAdminLabel,
        },
      });
      setNotes("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save observation.");
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(
    id: string,
    status: "active" | "superseded",
    overrideType?: FloodType,
  ) {
    setError(null);
    try {
      await updateStatusFn({
        data: {
          id,
          status,
          flood_type: overrideType,
          actor: currentAdminLabel,
          reason:
            status === "superseded"
              ? "Marked superseded in admin calibration panel"
              : "Approved / restored in admin calibration panel",
        },
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    }
  }

  const currentMargin =
    currentTrigger.triggerStageM !== null
      ? currentTrigger.triggerStageM - buntunCurrentM
      : null;
  const previewMargin =
    previewTrigger.triggerStageM !== null
      ? previewTrigger.triggerStageM - buntunCurrentM
      : null;

  return (
    <div className="flex flex-col gap-4">
      {/* Header & Node Selector */}
      <div className="panel flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center sm:p-5">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
            History-Based Flood Calibration
          </div>
          <h2 className="mt-0.5 text-lg font-bold tracking-tight">
            Buntun River Flood Trigger Observations
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Anchor each street node to observed Buntun Bridge levels from past floods or verified flood marks.
          </p>
        </div>

        <select
          value={selectedNodeId}
          onChange={(e) => setSelectedNodeId(e.target.value)}
          className="rounded-xl border border-border bg-panel-elevated px-3.5 py-2 text-sm font-medium text-foreground"
        >
          {nodes.map((n) => (
            <option key={n.node_id} value={n.node_id}>
              {n.location_name} ({n.node_id})
            </option>
          ))}
        </select>
      </div>

      {/* Active Node Summary + Before-Save Margin Preview */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="panel p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Current Active Trigger
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-bold">
              {currentTrigger.triggerStageM !== null
                ? `${currentTrigger.triggerStageM.toFixed(2)} m`
                : "Unanchored"}
            </span>
            <span className="rounded-full border border-border bg-panel-elevated px-2.5 py-0.5 font-mono text-[10px] uppercase">
              {currentTrigger.confidence} · {currentTrigger.observationCount} obs
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {currentMargin !== null
              ? `Current margin at Buntun ${buntunCurrentM.toFixed(2)} m: ${currentMargin.toFixed(2)} m below trigger`
              : "No river_overflow observations yet — relying on live ultrasonic depth."}
          </p>
          {currentTrigger.hasDisagreement && (
            <p className="mt-1.5 font-mono text-[11px] text-risk-warn">
              ⚠ Reports span {currentTrigger.minObservedM?.toFixed(2)}m –{" "}
              {currentTrigger.maxObservedM?.toFixed(2)}m (review range)
            </p>
          )}
        </div>

        <div className="panel border-primary/40 p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-primary">
            Before-Save Margin Preview
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-bold">
              {previewTrigger.triggerStageM !== null
                ? `${previewTrigger.triggerStageM.toFixed(2)} m`
                : "Unanchored"}
            </span>
            <span className="font-mono text-xs text-muted-foreground">
              {previewMargin !== null
                ? `Margin → ${previewMargin.toFixed(2)} m`
                : "Local ponding only"}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {floodType === "local_ponding"
              ? "Local drainage ponding is logged for analysis without altering the Buntun river trigger."
              : "Shows how this observation updates the active river trigger before saving."}
          </p>
        </div>
      </div>

      {/* Pending Sensor-Triggered Queue */}
      {pendingQueue.length > 0 && (
        <div className="panel border-risk-warn/60 p-4">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-risk-warn">
            Pending Auto-Detected Events ({pendingQueue.length})
          </div>
          <div className="mt-2.5 flex flex-col gap-2">
            {pendingQueue.map((item) => (
              <div
                key={item.id}
                className="panel-elevated flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
              >
                <div>
                  <span className="font-semibold">{item.event_name}</span> · Buntun{" "}
                  <span className="font-mono font-bold">
                    {Number(item.buntun_stage_m).toFixed(2)} m
                  </span>{" "}
                  ({item.observed_date})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleStatusChange(item.id, "active", "river_overflow")}
                    className="rounded-lg bg-primary px-2.5 py-1 font-mono text-[11px] font-semibold text-primary-foreground"
                  >
                    Approve as River Trigger
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStatusChange(item.id, "active", "local_ponding")}
                    className="rounded-lg border border-border bg-panel px-2.5 py-1 font-mono text-[11px]"
                  >
                    Mark Local Ponding
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStatusChange(item.id, "superseded")}
                    className="rounded-lg border border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add Observation Form */}
      <form onSubmit={handleSubmit} className="panel grid grid-cols-1 gap-3 p-4 sm:grid-cols-3 sm:p-5">
        <div className="sm:col-span-3">
          <h3 className="text-sm font-semibold">Add Field / Historical Observation</h3>
          {error && <p className="mt-1 text-xs font-medium text-risk-critical">{error}</p>}
        </div>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">
            Buntun Stage (m)
          </span>
          <input
            type="number"
            step="0.01"
            min="1"
            max="20"
            required
            value={stageInput}
            onChange={(e) => setStageInput(e.target.value)}
            className="rounded-lg border border-border bg-panel-elevated px-3 py-2 font-mono text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">
            Flood Event / Reference
          </span>
          <input
            type="text"
            required
            placeholder="e.g. Typhoon Ulysses (2020)"
            value={eventName}
            onChange={(e) => setEventName(e.target.value)}
            className="rounded-lg border border-border bg-panel-elevated px-3 py-2 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">
            Observed Date
          </span>
          <input
            type="date"
            required
            value={observedDate}
            onChange={(e) => setObservedDate(e.target.value)}
            className="rounded-lg border border-border bg-panel-elevated px-3 py-2 font-mono text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">Source</span>
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as ObservationSource)}
            className="rounded-lg border border-border bg-panel-elevated px-3 py-2 text-sm"
          >
            <option value="bdrrmc">BDRRMC / Barangay Official</option>
            <option value="cdrrmo_record">CDRRMO / PDRRMO Record</option>
            <option value="flood_mark">Measured Wall / Post Flood Mark</option>
            <option value="resident">Resident Interview</option>
            <option value="own_sensor">HydroCast Ultrasonic Sensor</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">
            Flood Mechanism
          </span>
          <select
            value={floodType}
            onChange={(e) => setFloodType(e.target.value as FloodType)}
            className="rounded-lg border border-border bg-panel-elevated px-3 py-2 text-sm"
          >
            <option value="river_overflow">Cagayan River Overflow / Backwater</option>
            <option value="local_ponding">Local Rain / Drainage Ponding</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">Confidence</span>
          <select
            value={confidence}
            onChange={(e) => setConfidence(e.target.value as ObservationConfidence)}
            className="rounded-lg border border-border bg-panel-elevated px-3 py-2 text-sm"
          >
            <option value="high">High (Verified mark / official log)</option>
            <option value="medium">Medium (Corroborated resident consensus)</option>
            <option value="low">Low (Single rough estimate)</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs sm:col-span-2">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">
            Field Notes (Optional)
          </span>
          <input
            type="text"
            placeholder="e.g. Water first reached asphalt edge in front of chapel"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="rounded-lg border border-border bg-panel-elevated px-3 py-2 text-sm"
          />
        </label>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={saving || !selectedNodeId}
            className="w-full cursor-pointer rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save Observation"}
          </button>
        </div>
      </form>

      {/* Non-Destructive Audit History */}
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border p-4">
          <h3 className="text-sm font-semibold">Observation Audit Log</h3>
          <span className="font-mono text-[10px] uppercase text-muted-foreground">
            Non-destructive history
          </span>
        </div>

        {loading ? (
          <div className="p-4 text-xs text-muted-foreground">Loading audit log…</div>
        ) : nodeHistory.length === 0 ? (
          <div className="p-4 text-xs text-muted-foreground">
            No observations logged for this node yet.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {nodeHistory.map((obs) => {
              const superseded = obs.status === "superseded";
              return (
                <div
                  key={obs.id}
                  className={`flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs ${
                    superseded ? "opacity-55" : ""
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold">
                        {Number(obs.buntun_stage_m).toFixed(2)} m
                      </span>
                      <span className="font-semibold">{obs.event_name}</span>
                      <span className="rounded-full border border-border bg-panel-elevated px-2 py-0.5 font-mono text-[10px] uppercase">
                        {obs.flood_type === "river_overflow" ? "River" : "Ponding"} ·{" "}
                        {obs.confidence}
                      </span>
                      {superseded && (
                        <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                          Superseded
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-muted-foreground">
                      {obs.observed_date} · Source: {obs.source} · Logged by {obs.entered_by}
                      {obs.notes ? ` — "${obs.notes}"` : ""}
                    </div>
                  </div>

                  {superseded ? (
                    <button
                      type="button"
                      onClick={() => handleStatusChange(obs.id, "active")}
                      className="rounded-lg border border-border bg-panel-elevated px-2.5 py-1 font-mono text-[11px] hover:border-primary/50"
                    >
                      Restore
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleStatusChange(obs.id, "superseded")}
                      className="rounded-lg border border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      Supersede
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}