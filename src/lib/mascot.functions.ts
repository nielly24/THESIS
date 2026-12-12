import { createServerFn } from "@tanstack/react-start";
import type { BuddyLevel } from "@/components/HydroBuddy";

export type MascotLang = "en" | "tl" | "ilo";

export interface MascotBriefingInput {
  level: BuddyLevel;
  place: string;
  lang: MascotLang;
  threatScore?: number;
  overrideReason?: string | null;
  depthM?: number;
  rainMaxPct?: number;
  buntunCurrentM?: number;
  marginM?: number | null;
  triggerStageM?: number | null;
  triggerConfidence?: string;
  observationCount?: number;
  hoursToTrigger?: number | null;
  activeNodeName?: string | null;
  question?: string | null;
}

export interface MascotBriefingResult {
  headline: string;
  message: string;
  answer: string | null;
  aiPowered: boolean;
}

interface CacheEntry {
  expiresAt: number;
  value: MascotBriefingResult;
}

const CACHE_TTL_MS = 5 * 60_000;
const responseCache = new Map<string, CacheEntry>();

function buildCacheKey(input: MascotBriefingInput): string {
  const depthBucket = Math.round((input.depthM ?? 0) * 20);
  const rainBucket = Math.round((input.rainMaxPct ?? 0) / 10);
  const riverBucket = Math.round((input.buntunCurrentM ?? 0) * 5);
  const marginBucket =
    typeof input.marginM === "number" ? Math.round(input.marginM * 5) : "unanchored";
  const q = (input.question ?? "").trim().toLowerCase();
  return [
    input.level,
    input.place,
    input.lang,
    input.threatScore ?? -1,
    input.overrideReason ?? "none",
    depthBucket,
    rainBucket,
    riverBucket,
    marginBucket,
    q,
  ].join("|");
}

function deterministicFallback(input: MascotBriefingInput): MascotBriefingResult {
  const depthCm = Math.round((input.depthM ?? 0) * 100);
  const nodeLabel = input.activeNodeName ?? input.place;
  const riverText =
    typeof input.buntunCurrentM === "number"
      ? `${input.buntunCurrentM.toFixed(2)} m`
      : "normal baseline";

  const marginSummary =
    typeof input.marginM === "number" && typeof input.triggerStageM === "number"
      ? input.marginM >= 0
        ? `Still ${input.marginM.toFixed(2)} m below the ${input.triggerStageM.toFixed(2)} m historical flood trigger.`
        : `Exceeded the ${input.triggerStageM.toFixed(2)} m flood trigger by ${Math.abs(input.marginM).toFixed(2)} m!`
      : "Historical river trigger not yet anchored; monitoring live street depth and rain.";

  const copy: Record<
    MascotLang,
    Record<BuddyLevel, { headline: string; message: string }>
  > = {
    en: {
      safe: {
        headline: "All clear on the streets!",
        message: `No street flooding in ${input.place}. Cagayan River at Buntun is ${riverText}. ${marginSummary}`,
      },
      watch: {
        headline: "Keep an eye on low roads",
        message: `Light rain or rising water near ${input.place}. Buntun is at ${riverText}. ${marginSummary}`,
      },
      warn: {
        headline: "Get ready & stay alert",
        message: `Elevated flood risk near ${nodeLabel} (Buntun ${riverText}). ${marginSummary}`,
      },
      danger: {
        headline: input.overrideReason
          ? "Sensor Alert: Street Flooding!"
          : "Flood danger on low roads",
        message: input.overrideReason
          ? `Sensor override (${input.overrideReason}). Low roads near ${nodeLabel} may stall tricycles and sedans.`
          : `Water depth is ${depthCm} cm near ${nodeLabel}. ${marginSummary}`,
      },
      critical: {
        headline: "Act now — severe flood risk!",
        message: input.overrideReason
          ? `Critical sensor override (${input.overrideReason}) at ${nodeLabel}. Follow barangay evacuation advisories.`
          : `Critical flood level (${depthCm} cm) at ${nodeLabel}. ${marginSummary}`,
      },
      nodata: {
        headline: "Checking river & street feeds…",
        message: "Syncing live ESP32 sensors, Buntun Bridge gauge, and historical triggers.",
      },
    },
    tl: {
      safe: {
        headline: "Ligtas ang mga kalsada!",
        message: `Walang baha sa ${input.place}. Nasa ${riverText} ang Buntun Bridge.`,
      },
      watch: {
        headline: "Magmatyag sa mababang daan",
        message: `May ulan o pagtaas ng tubig malapit sa ${input.place} (Buntun ${riverText}).`,
      },
      warn: {
        headline: "Maghanda at mag-ingat",
        message: `Tumataas ang banta ng baha malapit sa ${nodeLabel}. Ihanda ang go-bag.`,
      },
      danger: {
        headline: input.overrideReason
          ? "Sensor Alert: Baha sa Kalsada!"
          : "Panganib ng baha sa daan",
        message: `Umabot na sa ${depthCm} cm ang tubig sa ${nodeLabel}. Huwag nang idaan ang tricycle sa mababang bahagi.`,
      },
      critical: {
        headline: "Lumikas na — kritikal ang baha!",
        message: `Kritikal na ang tubig (${depthCm} cm) sa ${nodeLabel}. Sundin agad ang abiso ng barangay.`,
      },
      nodata: {
        headline: "Sinusuri ang sensor at ilog…",
        message: "Kinukuha ang live na datos mula sa ESP32 sensor at Buntun Bridge.",
      },
    },
    ilo: {
      safe: {
        headline: "Natalged dagiti kalsada!",
        message: `Awan ti layus ditoy ${input.place}. Adda iti ${riverText} ti Karayan Cagayan idiay Buntun.`,
      },
      watch: {
        headline: "Agbantay kadagiti nababa a dalan",
        message: `Adda tudo wenno ngumatngato a danum idiay ${input.place} (Buntun ${riverText}).`,
      },
      warn: {
        headline: "Agsagana ken agannad",
        message: `Ngumatngato ti peggad ti layus iti ${nodeLabel}. Isagana dagiti kasapulan nga alikamen.`,
      },
      danger: {
        headline: input.overrideReason
          ? "Sensor Alert: Layus iti Kalsada!"
          : "Pegged ti layus iti dalan",
        message: `Dumanon iti ${depthCm} cm ti danum idiay ${nodeLabel}. Saan a labsan babaen ti tricycle wenno lugan.`,
      },
      critical: {
        headline: "Agtignay itan — kritikal ti layus!",
        message: `Kritikal ti kauneg ti danum (${depthCm} cm) idiay ${nodeLabel}. Suroten dagus ti bilin ti barangay.`,
      },
      nodata: {
        headline: "Kitkitaen ti karayan ken sensor…",
        message: "Alaen ti live a datos manipud ESP32 sensor ken Buntun Bridge.",
      },
    },
  };

  const base = copy[input.lang][input.level];

  let answer: string | null = null;
  if (input.question) {
    const q = input.question.toLowerCase();
    if (q.includes("tricycle") || q.includes("passable") || q.includes("vehicle")) {
      answer =
        depthCm >= 30
          ? `Not recommended — street water is ${depthCm} cm deep (above tricycle exhaust/floorboard height). Use an alternate higher route.`
          : depthCm >= 15
            ? `Passable with caution (${depthCm} cm curb ponding). Drive slowly to avoid wake surge.`
            : `Yes, roads are passable right now (${depthCm} cm depth).`;
    } else if (q.includes("override") || q.includes("why") || q.includes("alert")) {
      answer = input.overrideReason
        ? `An alert fired because ${input.overrideReason}, overriding low weather forecasts due to real street water buildup.`
        : `Current Threat Index is ${input.threatScore ?? 0}% based on Open-Meteo rain (${input.rainMaxPct ?? 0}%), Buntun River (${riverText}), and street depth (${depthCm} cm).`;
    } else {
      answer =
        typeof input.marginM === "number" && typeof input.triggerStageM === "number"
          ? input.marginM >= 0
            ? `Cagayan River at Buntun is ${riverText} — still ${input.marginM.toFixed(2)} m below this street's ${input.triggerStageM.toFixed(2)} m historical flood trigger (${input.observationCount ?? 0} observations).`
            : `Cagayan River at Buntun (${riverText}) has exceeded this street's ${input.triggerStageM.toFixed(2)} m historical flood trigger by ${Math.abs(input.marginM).toFixed(2)} m.`
          : `Cagayan River at Buntun Bridge is currently ${riverText} with ${input.rainMaxPct ?? 0}% rain chance. No historical flood trigger stage is anchored for this street yet.`;
    }
  }

  return {
    headline: base.headline,
    message: base.message,
    answer,
    aiPowered: false,
  };
}

export const getMascotBriefing = createServerFn({ method: "POST" })
  .inputValidator((data: MascotBriefingInput) => data)
  .handler(async ({ data }): Promise<MascotBriefingResult> => {
    const fallback = deterministicFallback(data);
    const apiKey = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    if (!apiKey || data.level === "nodata") {
      return fallback;
    }

    const cacheKey = buildCacheKey(data);
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    try {
      const langName =
        data.lang === "tl"
          ? "natural conversational Tagalog"
          : data.lang === "ilo"
            ? "natural conversational Ilocano (Cagayan Valley)"
            : "clear, friendly Philippine English";

      const triggerContext =
        typeof data.triggerStageM === "number" && typeof data.marginM === "number"
          ? `${data.triggerStageM.toFixed(2)} m (${data.triggerConfidence ?? "estimated"}, ${data.observationCount ?? 0} obs) — current margin: ${data.marginM.toFixed(2)} m below trigger`
          : "Unanchored (no historical flood trigger stage recorded yet)";

      const prompt = [
        `You are HydroBuddy, the friendly local flood-watch mascot for Tuguegarao City, Cagayan.`,
        `Write strictly in ${langName}.`,
        `Live telemetry:`,
        `- Alert level: ${data.level.toUpperCase()} (Threat Score: ${data.threatScore ?? 0}%)`,
        `- Location / Active Node: ${data.activeNodeName ?? data.place}`,
        `- Measured street water depth: ${((data.depthM ?? 0) * 100).toFixed(0)} cm`,
        `- Sensor override active: ${data.overrideReason ?? "None"}`,
        `- Next 3h rain probability: ${data.rainMaxPct ?? 0}%`,
        `- Cagayan River at Buntun Bridge: ${typeof data.buntunCurrentM === "number" ? `${data.buntunCurrentM.toFixed(2)} m` : "normal"}`,
        `- Historical river flood trigger: ${triggerContext}`,
        typeof data.hoursToTrigger === "number" && data.hoursToTrigger > 0
          ? `- Estimated time to trigger at current rise rate: ~${data.hoursToTrigger.toFixed(1)} hours`
          : "",
        data.question ? `- Resident question to answer: "${data.question}"` : "",
        `Rules:`,
        `1. Return valid JSON matching: {"headline": string, "message": string, "answer": string | null}.`,
        `2. "headline": max 6 words, punchy status title.`,
        `3. "message": 1-2 short sentences (max 28 words) giving practical local advice based on Buntun stage vs. historical flood trigger and street depth.`,
        `4. "answer": if a resident question was provided, answer it directly in 1-2 short sentences; otherwise null.`,
      ]
        .filter(Boolean)
        .join("\n");

      const res = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.35,
            },
          }),
        },
      );

      if (!res.ok) return fallback;

      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
      const parsed = JSON.parse(raw) as {
        headline?: string;
        message?: string;
        answer?: string | null;
      };

      const result: MascotBriefingResult = {
        headline: parsed.headline?.trim() || fallback.headline,
        message: parsed.message?.trim() || fallback.message,
        answer: data.question ? parsed.answer?.trim() || fallback.answer : null,
        aiPowered: true,
      };

      responseCache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        value: result,
      });

      return result;
    } catch {
      return fallback;
    }
  });