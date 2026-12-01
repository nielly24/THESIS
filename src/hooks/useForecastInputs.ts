import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getNoahStatus } from "@/lib/noah.functions";
import { getPagasaSignal } from "@/lib/pagasa.functions";
import { fetchOpenMeteoRain, TUGUEGARAO } from "@/lib/threat";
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

function coordinateKey(latitude: number, longitude: number) {
  return `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
}

export function useForecastInputs(nodes: Node[]) {
  const getNoah = useServerFn(getNoahStatus);
  const getPagasa = useServerFn(getPagasaSignal);
  const cityKey = coordinateKey(TUGUEGARAO.lat, TUGUEGARAO.lon);
  const nodeKeys = nodes.map((node) => [node.node_id, coordinateKey(node.latitude, node.longitude)]);

  return useQuery({
    queryKey: ["forecast-inputs", cityKey, nodeKeys],
    staleTime: FIVE_MINUTES,
    refetchInterval: FIVE_MINUTES,
    queryFn: async (): Promise<ForecastFeedData> => {
      const coordinates = new Map<string, { latitude: number; longitude: number }>([
        [cityKey, { latitude: TUGUEGARAO.lat, longitude: TUGUEGARAO.lon }],
      ]);
      for (const node of nodes) {
        coordinates.set(coordinateKey(node.latitude, node.longitude), {
          latitude: node.latitude,
          longitude: node.longitude,
        });
      }

      const [weatherResults, noahResult, pagasaResult] = await Promise.all([
        Promise.all(
          Array.from(coordinates.entries()).map(async ([key, point]) => {
            try {
              return [key, await fetchOpenMeteoRain(point.latitude, point.longitude)] as const;
            } catch {
              return [key, null] as const;
            }
          }),
        ),
        getNoah().catch(() => null),
        getPagasa().catch(() => null),
      ]);

      const weatherByCoordinate = new Map(weatherResults);
      const noah = noahResult?.ok ? noahResult.status : "NORMAL";
      const pagasaSignal = pagasaResult?.ok ? pagasaResult.signal : 0;
      const noahAvailable = noahResult?.ok === true;
      const pagasaAvailable = pagasaResult?.ok === true;
      const cityWeather = weatherByCoordinate.get(cityKey);

      const byNode = Object.fromEntries(
        nodes.map((node) => {
          const rain = weatherByCoordinate.get(coordinateKey(node.latitude, node.longitude));
          return [node.node_id, {
            rainMax6Pct: rain?.maxNext6 ?? 0,
            noah,
            pagasaSignal,
            sources: {
              rain: rain !== null && rain !== undefined,
              noah: noahAvailable,
              pagasa: pagasaAvailable,
            },
          } satisfies ForecastInputs];
        }),
      );

      return {
        byNode,
        region: {
          rainMax3Pct: cityWeather?.maxNext3 ?? 0,
          noah,
          pagasaSignal,
        },
      };
    },
  });
}