import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { AuthGate } from "@/components/AuthGate";
import { api } from "@/lib/api";
import type { Node } from "@/lib/types";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Provisioning · HydroCast" },
      { name: "description", content: "Generate gateway API keys and register LoRa edge nodes." },
    ],
  }),
  component: () => (
    <AuthGate>
      <div className="flex min-h-screen flex-col">
        <AppShell />
        <AdminPage />
      </div>
    </AuthGate>
  ),
});

function AdminPage() {
  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-6 py-5">
      <div className="grid gap-4 lg:grid-cols-2">
        <GatewaySection />
        <NodeSection />
      </div>
      <GatewayRegistry />
    </div>
  );
}

function GatewayRegistry() {
  const qc = useQueryClient();
  const gatewaysQuery = useQuery({ queryKey: ["gateways"], queryFn: api.listGateways });
  const nodesQuery = useQuery({ queryKey: ["nodes"], queryFn: api.listNodes });

  const removeGateway = useMutation({
    mutationFn: (id: string) => api.deleteGateway(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gateways"] });
      qc.invalidateQueries({ queryKey: ["nodes"] });
    },
  });
  const removeNode = useMutation({
    mutationFn: (id: string) => api.deleteNode(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["nodes"] }),
  });

  const gateways = gatewaysQuery.data ?? [];
  const nodes = nodesQuery.data ?? [];

  return (
    <section className="panel">
      <header className="border-b border-border p-4">
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
          Registry
        </div>
        <h2 className="mt-1 text-lg font-semibold tracking-tight">Gateway registry</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Every provisioned gateway with the edge nodes attached to it.
        </p>
      </header>

      {gateways.length === 0 ? (
        <div className="p-6 text-sm text-muted-foreground">
          No gateways yet — provision one above to get started.
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {gateways.map((gw) => {
            const attached = nodes.filter((n) => n.gateway_id === gw.id);
            return (
              <li key={gw.id} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        background:
                          gw.status === "online"
                            ? "var(--color-risk-safe)"
                            : "var(--color-muted-foreground)",
                      }}
                    />
                    <span className="font-medium">{gw.name}</span>
                    <span className="rounded-md border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      {attached.length} node{attached.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <button
                    onClick={() => removeGateway.mutate(gw.id)}
                    disabled={attached.length > 0 || removeGateway.isPending}
                    title={attached.length > 0 ? "Remove its nodes first" : "Delete gateway"}
                    className="rounded-md border border-border px-2.5 py-1 text-[11px] text-risk-danger hover:bg-panel-elevated disabled:opacity-40"
                  >
                    Delete gateway
                  </button>
                </div>

                {attached.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {attached.map((n) => (
                      <li
                        key={n.node_id}
                        className="flex items-center justify-between gap-3 rounded-md border border-border bg-panel-elevated px-3 py-2"
                      >
                        <div>
                          <div className="flex items-center gap-2 text-sm">
                            <span className="font-medium">{n.location_name}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {n.node_id}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                            {n.latitude.toFixed(4)}, {n.longitude.toFixed(4)} · baseline{" "}
                            {n.baseline_depth_cm} cm
                          </div>
                        </div>
                        <button
                          onClick={() => removeNode.mutate(n.node_id)}
                          disabled={removeNode.isPending}
                          className="rounded-md border border-border px-2.5 py-1 text-[11px] text-risk-danger hover:bg-panel disabled:opacity-40"
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function GatewaySection() {
  const qc = useQueryClient();
  const gatewaysQuery = useQuery({ queryKey: ["gateways"], queryFn: api.listGateways });
  const [name, setName] = useState("");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const create = useMutation({
    mutationFn: (n: string) => api.createGateway(n),
    onSuccess: (gw) => {
      qc.invalidateQueries({ queryKey: ["gateways"] });
      setName("");
      setRevealed((r) => ({ ...r, [gw.id]: true }));
    },
  });

  return (
    <section className="panel">
      <header className="border-b border-border p-4">
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
          Gateways
        </div>
        <h2 className="mt-1 text-lg font-semibold tracking-tight">Main modules</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Each gateway forwards LoRa telemetry to <code className="text-foreground">POST /api/gateway/upload</code>{" "}
          using its <code className="text-foreground">X-API-Key</code> header.
        </p>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate(name.trim());
        }}
        className="flex gap-2 border-b border-border p-4"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Gateway name (e.g. Riverside Gateway)"
          className="flex-1 rounded-md border border-input bg-panel-elevated px-3 py-2 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/30"
        />
        <button
          type="submit"
          disabled={!name.trim() || create.isPending}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          Provision
        </button>
      </form>

      <ul className="divide-y divide-border">
        {gatewaysQuery.data?.map((gw) => (
          <li key={gw.id} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      background: gw.status === "online" ? "var(--color-risk-safe)" : "var(--color-muted-foreground)",
                    }}
                  />
                  <span className="font-medium">{gw.name}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">{gw.id}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                  Last seen:{" "}
                  {gw.last_connected ? new Date(gw.last_connected).toLocaleString() : "never"}
                </div>
              </div>
              <button
                onClick={() => setRevealed((r) => ({ ...r, [gw.id]: !r[gw.id] }))}
                className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-panel-elevated"
              >
                {revealed[gw.id] ? "Hide" : "Reveal"} key
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 truncate rounded-md border border-border bg-panel-elevated px-2.5 py-1.5 font-mono text-xs">
                {revealed[gw.id] ? gw.api_key : "•".repeat(Math.min(28, gw.api_key.length))}
              </code>
              <button
                onClick={() => navigator.clipboard.writeText(gw.api_key)}
                className="rounded-md border border-border px-2.5 py-1.5 text-[11px] hover:bg-panel-elevated"
              >
                Copy
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NodeSection() {
  const qc = useQueryClient();
  const gatewaysQuery = useQuery({ queryKey: ["gateways"], queryFn: api.listGateways });
  const nodesQuery = useQuery({ queryKey: ["nodes"], queryFn: api.listNodes });

  const [form, setForm] = useState<Node>({
    node_id: "",
    gateway_id: "",
    location_name: "",
    latitude: 14.65,
    longitude: 121.1,
    baseline_depth_cm: 400,
  });

  const create = useMutation({
    mutationFn: (n: Node) => api.createNode(n),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["nodes"] });
      setForm({ ...form, node_id: "", location_name: "" });
    },
  });

  return (
    <section className="panel">
      <header className="border-b border-border p-4">
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
          Edge nodes
        </div>
        <h2 className="mt-1 text-lg font-semibold tracking-tight">Sensor registry</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Register each ESP32 water-level node and attach it to its gateway.
        </p>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.node_id || !form.gateway_id || !form.location_name) return;
          create.mutate(form);
        }}
        className="grid grid-cols-2 gap-3 border-b border-border p-4"
      >
        <Field label="Node ID">
          <input
            value={form.node_id}
            onChange={(e) => setForm({ ...form, node_id: e.target.value })}
            placeholder="node-c1"
            className={inputClass}
          />
        </Field>
        <Field label="Gateway">
          <select
            value={form.gateway_id}
            onChange={(e) => setForm({ ...form, gateway_id: e.target.value })}
            className={inputClass}
          >
            <option value="">Select…</option>
            {gatewaysQuery.data?.map((gw) => (
              <option key={gw.id} value={gw.id}>
                {gw.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Location name" full>
          <input
            value={form.location_name}
            onChange={(e) => setForm({ ...form, location_name: e.target.value })}
            placeholder="Riverside station"
            className={inputClass}
          />
        </Field>
        <Field label="Latitude">
          <input
            type="number"
            step="0.0001"
            value={form.latitude}
            onChange={(e) => setForm({ ...form, latitude: Number(e.target.value) })}
            className={inputClass}
          />
        </Field>
        <Field label="Longitude">
          <input
            type="number"
            step="0.0001"
            value={form.longitude}
            onChange={(e) => setForm({ ...form, longitude: Number(e.target.value) })}
            className={inputClass}
          />
        </Field>
        <Field label="Baseline depth (cm)" full>
          <input
            type="number"
            value={form.baseline_depth_cm}
            onChange={(e) => setForm({ ...form, baseline_depth_cm: Number(e.target.value) })}
            className={inputClass}
          />
        </Field>
        <div className="col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={create.isPending}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            Register node
          </button>
        </div>
      </form>

      <ul className="divide-y divide-border">
        {nodesQuery.data?.map((n) => (
          <li key={n.node_id} className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-medium">{n.location_name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{n.node_id}</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                {n.latitude.toFixed(4)}, {n.longitude.toFixed(4)} · baseline {n.baseline_depth_cm} cm
              </div>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">{n.gateway_id}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const inputClass =
  "w-full rounded-md border border-input bg-panel-elevated px-3 py-2 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/30";

function Field({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <label className={`flex flex-col gap-1 ${full ? "col-span-2" : ""}`}>
      <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  );
}
