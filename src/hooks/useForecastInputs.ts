import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getPagasaFloodAdvisory } from "@/lib/pagasaAdvisory.functions";
import { getPagasaSignal } from "@/lib/pagasa.functions";
import { fetchOpenMeteoRain } from "@/lib/threat";
import type { ForecastInputs, Node } from "@/lib/types";

const FIVE_MINUTES = 5 * 60_000;

export interface ForecastFeedData {
  byNode: Record<string, ForecastInputs>;
  region: {
    rainMax3Pct: number;
    noah: ForecastInputs["noah"];
    pagasaSignal: number;
  };
}

export function useForecastInputs(nodes: Node[]) {
  const getPagasaAdvisory = useServerFn(getPagasaFloodAdvisory);
  const getPagasa = useServerFn(getPagasaSignal);
  const nodeIds = nodes.map((node) => node.node_id);

  return useQuery({
    queryKey: ["forecast-inputs", nodeIds],
    staleTime: FIVE_MINUTES,
    refetchInterval: FIVE_MINUTES,
    queryFn: async (): Promise<ForecastFeedData> => {
      const [rain, advisoryResult, pagasaResult] = await Promise.all([
        fetchOpenMeteoRain().catch(() => null),
        getPagasaAdvisory().catch(() => null),
        getPagasa().catch(() => null),
      ]);

      const rainMax3Pct = rain?.maxNext3 ?? 0;
      const noah = advisoryResult?.ok ? advisoryResult.status : "NORMAL";
      const pagasaSignal = pagasaResult?.ok ? pagasaResult.signal : 0;
      const rainAvailable = rain !== null;
      const advisoryAvailable = advisoryResult?.ok === true;
      const pagasaAvailable = pagasaResult?.ok === true;

      const byNode = Object.fromEntries(
        nodes.map((node) => [
          node.node_id,
          {
            rainMax6Pct: rainMax3Pct,
            noah,
            pagasaSignal,
            sources: {
              rain: rainAvailable,
              noah: advisoryAvailable,
              pagasa: pagasaAvailable,
            },
          } satisfies ForecastInputs,
        ]),
      );

      return {
        byNode,
        region: {
          rainMax3Pct,
          noah,
          pagasaSignal,
        },
      };
    },
  });
}