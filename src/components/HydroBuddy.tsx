import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  getMascotBriefing,
  type MascotBriefingResult,
  type MascotLang,
} from "@/lib/mascot.functions";

export type BuddyLevel =
  | "safe"
  | "watch"
  | "warn"
  | "danger"
  | "critical"
  | "nodata";

const MOODS: Record<
  BuddyLevel,
  { label: string; title: string; tip: string; color: string; mouth: string }
> = {
  safe: {
    label: "Safe",
    title: "Looking good!",
    tip: "No flooding detected right now.",
    color: "var(--risk-safe)",
    mouth: "M38 70 Q50 82 62 70",
  },
  watch: {
    label: "Watch",
    title: "Keep an eye out",
    tip: "Water is rising. Check back often.",
    color: "var(--risk-watch)",
    mouth: "M40 74 Q50 78 60 74",
  },
  warn: {
    label: "Warning",
    title: "Get ready",
    tip: "Prepare your go-bag and follow local advisories.",
    color: "var(--risk-warn)",
    mouth: "M40 75 L60 75",
  },
  danger: {
    label: "Danger",
    title: "Flood danger",
    tip: "Avoid flooded roads and be ready to move to higher ground.",
    color: "var(--risk-danger)",
    mouth: "M39 80 Q50 68 61 80",
  },
  critical: {
    label: "Critical",
    title: "Act now",
    tip: "Move to safety and follow your barangay's evacuation instructions.",
    color: "var(--risk-critical)",
    mouth: "M43 78 a7 7 0 1 0 14 0 a7 7 0 1 0 -14 0",
  },
  nodata: {
    label: "Syncing",
    title: "Checking river & weather feeds...",
    tip: "Fetching Buntun Bridge water level and historical flood triggers.",
    color: "var(--muted-foreground)",
    mouth: "M43 76 L57 76",
  },
};

const QUICK_QUESTIONS: { label: string; prompt: string }[] = [
  { label: "Tricycle passable?", prompt: "Is the road passable for tricycles and cars right now?" },
  { label: "Why this alert?", prompt: "Why is the current alert or threat level active?" },
  { label: "River outlook?", prompt: "How close is the Cagayan River to street level?" },
];

export interface HydroBuddyProps {
  level: BuddyLevel;
  place: string;
  detail?: string;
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
}

export function HydroBuddy({
  level,
  place,
  detail,
  threatScore,
  overrideReason,
  depthM,
  rainMaxPct,
  buntunCurrentM,
  marginM,
  triggerStageM,
  triggerConfidence,
  observationCount,
  hoursToTrigger,
  activeNodeName,
}: HydroBuddyProps) {
  const fetchBriefing = useServerFn(getMascotBriefing);
  const [lang, setLang] = useState<MascotLang>("en");
  const [selectedQuestion, setSelectedQuestion] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<MascotBriefingResult | null>(null);
  const [thinking, setThinking] = useState(false);
  const [hop, setHop] = useState(false);

  const mood = MOODS[level];
  const urgent = level === "danger" || level === "critical";
  const calm = level === "safe" || level === "watch";
  const rainy = (rainMaxPct ?? 0) >= 50 || level === "warn" || urgent;

  useEffect(() => {
    let cancelled = false;
    setThinking(true);

    fetchBriefing({
      data: {
        level,
        place,
        lang,
        threatScore,
        overrideReason,
        depthM,
        rainMaxPct,
        buntunCurrentM,
        marginM,
        triggerStageM,
        triggerConfidence,
        observationCount,
        hoursToTrigger,
        activeNodeName,
        question: selectedQuestion,
      },
    })
      .then((res) => {
        if (!cancelled) setBriefing(res);
      })
      .catch(() => {
        if (!cancelled) setBriefing(null);
      })
      .finally(() => {
        if (!cancelled) setThinking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    fetchBriefing,
    level,
    place,
    lang,
    threatScore,
    overrideReason,
    depthM,
    rainMaxPct,
    buntunCurrentM,
    marginM,
    triggerStageM,
    triggerConfidence,
    observationCount,
    hoursToTrigger,
    activeNodeName,
    selectedQuestion,
  ]);

  const handleMascotTap = () => {
    setHop(true);
    setTimeout(() => setHop(false), 450);
  };

  const headline = briefing?.headline ?? mood.title;
  const bodyCopy = briefing?.message ?? detail ?? mood.tip;

  return (
    <section
      className="panel relative overflow-hidden transition-colors duration-300"
      role={urgent ? "alert" : "status"}
      style={{ borderColor: mood.color }}
    >
      <div className="flex flex-col gap-4 p-5 pb-8 sm:flex-row sm:items-center sm:gap-5 sm:p-6 sm:pb-8">
        {/* Interactive Reactive SVG Mascot */}
        <button
          type="button"
          onClick={handleMascotTap}
          title="Tap HydroBuddy"
          className="group relative mx-auto shrink-0 cursor-pointer rounded-2xl focus:outline-none sm:mx-0"
        >
          {urgent && (
            <span
              className="absolute inset-2 animate-ping rounded-full opacity-25"
              style={{ background: mood.color }}
              aria-hidden="true"
            />
          )}

          <svg
            viewBox="0 0 100 110"
            className={`relative h-24 w-24 transition-transform duration-300 ${
              hop ? "-translate-y-2 scale-105" : calm ? "animate-float" : "group-hover:scale-105"
            }`}
            aria-hidden="true"
          >
            {/* Ambient Raindrops during wet/alert conditions */}
            {rainy && (
              <g stroke="#38bdf8" strokeWidth="2.5" strokeLinecap="round" opacity="0.75">
                <line x1="14" y1="18" x2="11" y2="28" />
                <line x1="86" y1="16" x2="83" y2="26" />
                <line x1="10" y1="44" x2="7" y2="53" />
                <line x1="90" y1="42" x2="87" y2="51" />
              </g>
            )}

            {/* Water-Drop Body */}
            <path
              d="M50 6 C50 6 16 48 16 70 a34 34 0 0 0 68 0 C84 48 50 6 50 6Z"
              fill={mood.color}
            />

            {/* Gloss Highlight */}
            <ellipse cx="32" cy="58" rx="5" ry="10" fill="white" opacity="0.4" />

            {/* Eyebrows for Watch / Warn / Urgent */}
            {(level === "watch" || level === "warn") && (
              <path
                d="M32 52 L45 55 M68 52 L55 55"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
              />
            )}
            {urgent && (
              <path
                d="M32 54 L44 50 M68 54 L56 50"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
              />
            )}

            {/* Eyes */}
            {level === "nodata" ? (
              <>
                <path
                  d="M33 62 h12 M55 62 h12"
                  stroke="white"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <text
                  x="73"
                  y="32"
                  fill="var(--muted-foreground)"
                  fontSize="11"
                  fontWeight="800"
                >
                  Zzz
                </text>
              </>
            ) : urgent ? (
              <g>
                <circle cx="39" cy="61" r="6.5" fill="white" />
                <circle cx="61" cy="61" r="6.5" fill="white" />
                <circle cx="39" cy="61" r="2.8" fill="#0f172a" />
                <circle cx="61" cy="61" r="2.8" fill="#0f172a" />
                {/* Nervous Sweat Drop */}
                <path
                  d="M77 45 C77 45 73 51 73 54 a4 4 0 0 0 8 0 C81 51 77 45 77 45Z"
                  fill="#bae6fd"
                />
              </g>
            ) : (
              <g className="animate-blink" fill="white">
                <circle cx="39" cy="61" r="5" />
                <circle cx="61" cy="61" r="5" />
              </g>
            )}

            {/* Mouth */}
            <path
              d={mood.mouth}
              fill="none"
              stroke="white"
              strokeWidth="4"
              strokeLinecap="round"
            />

            {/* Rosy Cheeks when Calm */}
            {calm && (
              <g fill="#ff9bb3" opacity="0.8">
                <circle cx="29" cy="72" r="5" />
                <circle cx="71" cy="72" r="5" />
              </g>
            )}
          </svg>
        </button>

        {/* Speech & Controls */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold" style={{ color: mood.color }}>
                <span className={urgent ? "siren-flash" : ""}>● {mood.label}</span>
                <span className="text-muted-foreground"> · {place}</span>
              </p>

              {overrideReason && (
                <span
                  className="rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
                  style={{
                    color: "var(--risk-critical)",
                    borderColor: "var(--risk-critical)",
                    background: "color-mix(in oklch, var(--risk-critical) 14%, transparent)",
                  }}
                >
                  Sensor Override
                </span>
              )}

              {briefing?.aiPowered && (
                <span className="rounded-full border border-border bg-panel-elevated px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                  Gemini AI
                </span>
              )}
            </div>

            {/* Dialect Switcher: English / Tagalog / Ilocano */}
            <div
              className="inline-flex rounded-full border border-border bg-panel-elevated p-0.5 font-mono text-[10px]"
              role="group"
              aria-label="Mascot language"
            >
              {(["en", "tl", "ilo"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`rounded-full px-2 py-0.5 uppercase transition-colors ${
                    lang === code
                      ? "bg-primary font-bold text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>
          </div>

          <h2 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{headline}</h2>

          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {thinking && !briefing ? "Analyzing live sensor & river feeds…" : bodyCopy}
          </p>

          {/* Interactive Quick-Ask Chips */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {QUICK_QUESTIONS.map((q) => {
              const active = selectedQuestion === q.prompt;
              return (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => setSelectedQuestion(active ? null : q.prompt)}
                  className={`rounded-full border px-2.5 py-1 font-mono text-[10.5px] transition-colors ${
                    active
                      ? "border-primary bg-primary/15 font-semibold text-foreground"
                      : "border-border bg-panel-elevated/80 text-muted-foreground hover:border-primary/50 hover:text-foreground"
                  }`}
                >
                  {q.label}
                </button>
              );
            })}
          </div>

          {/* Inline Answer Bubble when a Quick Question is tapped */}
          {selectedQuestion && (
            <div className="mt-2.5 rounded-xl border border-border bg-panel-elevated/90 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-primary">
                  HydroBuddy Reply
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedQuestion(null)}
                  className="font-mono text-[10px] text-muted-foreground hover:text-foreground"
                >
                  Close ✕
                </button>
              </div>
              <p className="mt-1">
                {thinking
                  ? "Checking live telemetry…"
                  : briefing?.answer ?? "No additional details available."}
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="water-wave absolute inset-x-0 bottom-0" aria-hidden="true" />
    </section>
  );
}