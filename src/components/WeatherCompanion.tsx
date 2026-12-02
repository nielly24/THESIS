import type { RiskLevel } from "@/lib/types";

interface Props {
  risk: RiskLevel;
  locationLabel?: string;
}

const MOOD: Record<
  RiskLevel,
  {
    badge: string;
    headline: string;
    tip: string;
    color: string;
    cheekColor: string;
    expression: "happy" | "umbrella" | "alert";
  }
> = {
  safe: {
    badge: "All Clear",
    headline: "Dry roads & calm river levels in Tuguegarao!",
    tip: "Street drains are clear and Cagayan River is well below alert height. Have a safe trip!",
    color: "var(--color-risk-safe)",
    cheekColor: "#fda4af",
    expression: "happy",
  },
  watch: {
    badge: "Heads Up",
    headline: "Light rain clouds nearby — roads are still passable.",
    tip: "Bring an umbrella just in case. Sensors are keeping an eye on street drainage.",
    color: "var(--color-risk-watch)",
    cheekColor: "#fda4af",
    expression: "umbrella",
  },
  warn: {
    badge: "Rain Watch",
    headline: "Moderate rain expected — watch out for puddles.",
    tip: "Low-lying street gutters may fill slowly. Drive carefully through dips.",
    color: "var(--color-risk-warn)",
    cheekColor: "#fdba74",
    expression: "umbrella",
  },
  danger: {
    badge: "Rising Water",
    headline: "Water is rising on monitored streets!",
    tip: "Avoid low-lying roads and check the map below before heading out.",
    color: "var(--color-risk-danger)",
    cheekColor: "#fca5a5",
    expression: "alert",
  },
  critical: {
    badge: "Flood Alert",
    headline: "High flood risk detected — stay on higher ground!",
    tip: "Do not cross flooded roads. Follow barangay advisories and monitor live updates.",
    color: "var(--color-risk-critical)",
    cheekColor: "#fca5a5",
    expression: "alert",
  },
};

export function WeatherCompanion({ risk, locationLabel = "Tuguegarao City" }: Props) {
  const mood = MOOD[risk];

  return (
    <div
      className="panel relative overflow-hidden p-4 sm:p-5"
      style={{
        background: `linear-gradient(135deg, color-mix(in oklch, ${mood.color} 12%, var(--color-panel)) 0%, var(--color-panel) 65%)`,
      }}
    >
      <div className="flex items-center gap-3.5 sm:gap-5">
        {/* Cute Animated Raindrop Mascot */}
        <div className="animate-float shrink-0">
          <svg
            width="64"
            height="64"
            viewBox="0 0 80 80"
            fill="none"
            aria-hidden="true"
            className="h-14 w-14 sm:h-16 sm:w-16"
          >
            {/* Soft aura glow */}
            <circle cx="40" cy="44" r="30" fill={mood.color} fillOpacity="0.14" />

            {/* Umbrella if rainy/watch */}
            {mood.expression === "umbrella" && (
              <g>
                <path
                  d="M16 24 C22 10, 58 10, 64 24 Z"
                  fill="var(--color-primary)"
                  fillOpacity="0.85"
                />
                <path
                  d="M40 24 L40 44 C40 47, 36 47, 36 44"
                  stroke="var(--color-foreground)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </g>
            )}

            {/* Safety helmet if alert */}
            {mood.expression === "alert" && (
              <path
                d="M23 28 C25 16, 55 16, 57 28 Z"
                fill="var(--color-risk-watch)"
                stroke="var(--color-foreground)"
                strokeWidth="2"
              />
            )}

            {/* Cute Water Droplet Body */}
            <path
              d="M40 16 C40 16, 60 38, 60 51 C60 62.5, 51 70, 40 70 C29 70, 20 62.5, 20 51 C20 38, 40 16, 40 16 Z"
              fill={mood.color}
              fillOpacity="0.28"
              stroke={mood.color}
              strokeWidth="2.5"
            />

            {/* Highlight shine */}
            <path
              d="M28 45 C28 39, 32 33, 35 30"
              stroke="white"
              strokeOpacity="0.55"
              strokeWidth="2.5"
              strokeLinecap="round"
            />

            {/* Cute Eyes */}
            {mood.expression === "happy" ? (
              <>
                <path
                  d="M31 48 Q33.5 44.5 36 48"
                  stroke="var(--color-foreground)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <path
                  d="M44 48 Q46.5 44.5 49 48"
                  stroke="var(--color-foreground)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </>
            ) : (
              <>
                <circle cx="33.5" cy="48" r="2.4" fill="var(--color-foreground)" />
                <circle cx="46.5" cy="48" r="2.4" fill="var(--color-foreground)" />
              </>
            )}

            {/* Rosy Cheeks */}
            <ellipse cx="28.5" cy="52.5" rx="3" ry="1.8" fill={mood.cheekColor} fillOpacity="0.65" />
            <ellipse cx="51.5" cy="52.5" rx="3" ry="1.8" fill={mood.cheekColor} fillOpacity="0.65" />

            {/* Mouth */}
            {mood.expression === "alert" ? (
              <circle cx="40" cy="55.5" r="2.5" fill="var(--color-foreground)" />
            ) : (
              <path
                d="M36.5 53.5 Q40 57.5 43.5 53.5"
                stroke="var(--color-foreground)"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            )}
          </svg>
        </div>

        {/* Friendly Status Copy */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
              style={{
                color: mood.color,
                background: `color-mix(in oklch, ${mood.color} 16%, transparent)`,
              }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: mood.color }} />
              {mood.badge}
            </span>
            <span className="text-xs text-muted-foreground">{locationLabel}</span>
          </div>

          <h1 className="mt-1.5 text-base font-bold tracking-tight text-foreground sm:text-lg">
            {mood.headline}
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {mood.tip}
          </p>
        </div>
      </div>
    </div>
  );
}