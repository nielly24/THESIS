import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo } from "react";
import { useNodeStatuses } from "./useNodeStatuses";
import { getPagasaFloodAdvisory } from "@/lib/pagasaAdvisory.functions";
import { getPagasaSignal } from "@/lib/pagasa.functions";
import { computeThreatIndex, fetchOpenMeteoRain } from "@/lib/threat";
import { evaluateAlerts } from "@/lib/alerts";

const FIVE_MIN = 5 * 60_000;

export function useFloodAlerts() {
  const { statuses } = useNodeStatuses();
  const advisoryFn = useServerFn(getPagasaFloodAdvisory);
  const pagasaFn = useServerFn(getPagasaSignal);

  const feeds = useQuery({
    queryKey: ["alert-feeds"],
    refetchInterval: FIVE_MIN,
    staleTime: FIVE_MIN,
    queryFn: async () => {
      const [rain, advisory, pagasa] = await Promise.allSettled([
        fetchOpenMeteoRain(),
        advisoryFn(),
        pagasaFn(),
      ]);
      return {
        rainMaxPct: rain.status === "fulfilled" ? rain.value.maxNext3 : 0,
        noah:
          advisory.status === "fulfilled" && advisory.value.ok
            ? advisory.value.status
            : "NORMAL",
        pagasaSignal:
          pagasa.status === "fulfilled" && pagasa.value.ok
            ? pagasa.value.signal
            : 0,
      } as const;
    },
  });

  return useMemo(() => {
    const maxDepthM = statuses.reduce((m, s) => Math.max(m, s.waterLevelCm / 100), 0);
    const total = feeds.data
      ? computeThreatIndex({ ...feeds.data, depthM: maxDepthM }).total
      : null;
    return evaluateAlerts(statuses, total);
  }, [statuses, feeds.data]);
}