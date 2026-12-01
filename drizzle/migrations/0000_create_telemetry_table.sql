CREATE TABLE public.telemetry (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  node_id text NOT NULL REFERENCES public.nodes(node_id) ON DELETE CASCADE,
  gateway_id uuid REFERENCES public.gateways(id) ON DELETE CASCADE,
  water_distance_cm double precision NOT NULL,
  battery_voltage double precision,
  rssi integer,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX telemetry_node_recorded_idx ON public.telemetry (node_id, recorded_at DESC);

GRANT SELECT ON public.telemetry TO anon, authenticated;
GRANT ALL ON public.telemetry TO service_role;

ALTER TABLE public.telemetry ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read telemetry" ON public.telemetry FOR SELECT TO anon USING (true);
CREATE POLICY "Authenticated read telemetry" ON public.telemetry FOR SELECT TO authenticated USING (true);