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
    tip: "Fetching Buntun Bridge water level and road elevation.",
    color: "var(--muted-foreground)",
    mouth: "M43 76 L57 76",
  },
};

export function HydroBuddy({
  level,
  place,
  detail,
}: {
  level: BuddyLevel;
  place: string;
  detail?: string;
}) {
  const mood = MOODS[level];
  const urgent = level === "danger" || level === "critical";
  const calm = level === "safe" || level === "watch";

  return (
    <section
      className="panel relative overflow-hidden"
      role={urgent ? "alert" : "status"}
      style={{ borderColor: mood.color }}
    >
      <div className="flex items-center gap-5 p-6 pb-8">
        <svg
          viewBox="0 0 100 110"
          className={`h-24 w-24 shrink-0 ${calm ? "animate-float" : ""}`}
          aria-hidden="true"
        >
          <path
            d="M50 6 C50 6 16 48 16 70 a34 34 0 0 0 68 0 C84 48 50 6 50 6Z"
            fill={mood.color}
          />
          <ellipse cx="32" cy="58" rx="5" ry="10" fill="white" opacity="0.4" />
          {level === "nodata" ? (
            <path
              d="M33 62 h12 M55 62 h12"
              stroke="white"
              strokeWidth="4"
              strokeLinecap="round"
            />
          ) : (
            <g className="animate-blink" fill="white">
              <circle cx="39" cy="61" r="5" />
              <circle cx="61" cy="61" r="5" />
            </g>
          )}
          <path
            d={mood.mouth}
            fill="none"
            stroke="white"
            strokeWidth="4"
            strokeLinecap="round"
          />
          {calm && (
            <g fill="#ff9bb3" opacity="0.8">
              <circle cx="29" cy="72" r="5" />
              <circle cx="71" cy="72" r="5" />
            </g>
          )}
        </svg>

        <div>
          <p className="text-sm font-bold" style={{ color: mood.color }}>
            <span className={urgent ? "siren-flash" : ""}>● {mood.label}</span>
            <span className="text-muted-foreground"> · {place}</span>
          </p>
          <h2 className="text-2xl font-bold">{mood.title}</h2>
          <p className="text-muted-foreground">{detail ?? mood.tip}</p>
        </div>
      </div>
      <div className="water-wave absolute inset-x-0 bottom-0" aria-hidden="true" />
    </section>
  );
}