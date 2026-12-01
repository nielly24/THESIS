/**
 * Gateway telemetry ingestion endpoint (external callers: ESP32/LoRa gateway).
 *
 * POST /api/public/gateway/upload
 * Auth: gateway API key — `x-api-key` header or `api_key` body field.
 * Body: either a single reading
 *   { "node_id": "buntun-01", "water_distance_cm": 310.5, "battery_voltage": 3.98, "recorded_at": "ISO8601" }
 * or a batch
 *   { "readings": [ ...up to 100 readings... ] }
 *
 * `water_distance_cm` is the ultrasonic distance from sensor to water surface
 * (smaller = higher water), matching the dashboard convention.
 */

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-api-key",
};

const readingSchema = z.object({
  node_id: z.string().min(1).max(64).regex(/^[A-Za-z0-9._:-]+$/, "Invalid node_id"),
  water_distance_cm: z.number().min(0).max(3000),
  battery_voltage: z.number().min(0).max(25).nullish(),
  rssi: z.number().int().min(-130).max(10).nullish(),
  recorded_at: z.string().datetime().nullish(),
});

const bodySchema = z.object({
  api_key: z.string().min(8).max(128).optional(),
  readings: z.array(readingSchema).min(1).max(100).optional(),
  // Single-reading convenience form
  node_id: readingSchema.shape.node_id.optional(),
  water_distance_cm: z.number().min(0).max(3000).optional(),
  battery_voltage: z.number().min(0).max(25).nullish(),
  rssi: z.number().int().min(-130).max(10).nullish(),
  recorded_at: z.string().datetime().nullish(),
});

export const Route = createFileRoute("/api/public/gateway/upload")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS_HEADERS }),
      POST: async ({ request }) => {
        let raw: unknown;
        try {
          raw = await request.json();
        } catch {
          return Response.json({ error: "Invalid JSON body" }, { status: 400, headers: CORS_HEADERS });
        }
        const parsed = bodySchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json(
            {
              error: "Invalid payload",
              details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
            },
            { status: 400, headers: CORS_HEADERS },
          );
        }
        const body = parsed.data;

        const apiKey = request.headers.get("x-api-key") ?? body.api_key;
        if (!apiKey) {
          return Response.json(
            { error: "Missing gateway API key (x-api-key header or api_key field)" },
            { status: 401, headers: CORS_HEADERS },
          );
        }

        const readings =
          body.readings ??
          (body.node_id && typeof body.water_distance_cm === "number"
            ? [
                {
                  node_id: body.node_id,
                  water_distance_cm: body.water_distance_cm,
                  battery_voltage: body.battery_voltage ?? null,
                  rssi: body.rssi ?? null,
                  recorded_at: body.recorded_at ?? null,
                },
              ]
            : []);
        if (!readings.length) {
          return Response.json({ error: "No readings provided" }, { status: 400, headers: CORS_HEADERS });
        }

        // Caller is verified by gateway API key before any privileged write;
        // the service-role client is loaded only inside the handler.
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: gateway } = await supabaseAdmin
          .from("gateways")
          .select("id, name")
          .eq("api_key", apiKey)
          .maybeSingle();
        if (!gateway) {
          return Response.json({ error: "Unknown gateway API key" }, { status: 401, headers: CORS_HEADERS });
        }

        // Every reading's node must belong to the authenticated gateway.
        const nodeIds = Array.from(new Set(readings.map((r) => r.node_id)));
        const { data: ownedNodes } = await supabaseAdmin
          .from("nodes")
          .select("node_id")
          .eq("gateway_id", gateway.id)
          .in("node_id", nodeIds);
        const known = new Set((ownedNodes ?? []).map((n) => n.node_id));
        const unknown = nodeIds.filter((id) => !known.has(id));
        if (unknown.length) {
          return Response.json(
            { error: `Node(s) not registered to this gateway: ${unknown.join(", ")}` },
            { status: 403, headers: CORS_HEADERS },
          );
        }

        // Clamp timestamps: reject future-dated readings, keep recent ones.
        const now = Date.now();
        const rows = readings.map((r) => {
          let ts = r.recorded_at ? new Date(r.recorded_at) : new Date();
          if (
            Number.isNaN(ts.getTime()) ||
            ts.getTime() > now + 5 * 60_000 ||
            ts.getTime() < now - 7 * 24 * 60 * 60_000
          ) {
            ts = new Date();
          }
          return {
            node_id: r.node_id,
            gateway_id: gateway.id,
            water_distance_cm: r.water_distance_cm,
            battery_voltage: r.battery_voltage ?? null,
            rssi: r.rssi ?? null,
            recorded_at: ts.toISOString(),
          };
        });

        const { error: insertError } = await supabaseAdmin.from("telemetry").insert(rows);
        if (insertError) {
          console.error("[gateway/upload] telemetry insert failed:", insertError.message);
          return Response.json({ error: "Failed to store readings" }, { status: 500, headers: CORS_HEADERS });
        }

        await supabaseAdmin
          .from("gateways")
          .update({ status: "online", last_connected: new Date().toISOString() })
          .eq("id", gateway.id);

        return Response.json(
          { ok: true, gateway: gateway.name, stored: rows.length },
          { headers: CORS_HEADERS },
        );
      },
    },
  },
});
