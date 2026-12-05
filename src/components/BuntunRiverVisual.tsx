interface Props {
  currentHeightM: number;       // e.g., 4.12
  projectedHeightM: number;     // e.g., 4.12
  ratePerHourM?: number;        // e.g., 0.00
  riverFlowCms?: number;        // e.g., 462
  streetElevationM: number;     // e.g., 21.0
  riverElevationM: number;      // e.g., 15.12 (projected river surface AMSL)
  locationName: string;         // e.g., "Linao Road"
  updatedLabel?: string;        // e.g., "Updated 10 min ago"
  history24h?: number[];        // optional 24h readings ending at currentHeightM
}

export function BuntunRiverVisual({
  currentHeightM,
  projectedHeightM,
  ratePerHourM = 0,
  riverFlowCms = 462,
  streetElevationM,
  riverElevationM,
  locationName,
  updatedLabel = "Live",
  history24h,
}: Props) {
  const ALERT_M = 11.0;
  const ALARM_M = 12.0;
  const CRITICAL_M = 13.0;
  const GAUGE_MAX = 14.0;

  const status =
    currentHeightM >= CRITICAL_M
      ? { label: "CRITICAL", color: "var(--color-risk-critical)", desc: "River has exceeded Critical level." }
      : currentHeightM >= ALARM_M
        ? { label: "ALARM", color: "var(--color-risk-danger)", desc: "River has exceeded Alarm level." }
        : currentHeightM >= ALERT_M
          ? { label: "ALERT", color: "var(--color-risk-warn)", desc: "River has reached Alert level." }
          : {
              label: "NORMAL",
              color: "var(--color-risk-safe)",
              desc: `River is ${(ALERT_M - currentHeightM).toFixed(2)} m below the Alert level. No flood risk expected in the next 6 hours.`,
            };

  const clearanceM = streetElevationM - riverElevationM;
  const isClear = clearanceM > 0;

  // Vertical gauge helper (0m at bottom y=170, 14m at top y=14 -> height=156)
  const gaugeY = (m: number) => 170 - (Math.min(Math.max(m, 0), GAUGE_MAX) / GAUGE_MAX) * 156;
  const currentY = gaugeY(currentHeightM);

  // Trend chart data (fallback gentle curve if 24h array isn't passed)
  const samples =
    history24h && history24h.length >= 2
      ? history24h
      : [
          Math.max(0, currentHeightM - 0.14),
          Math.max(0, currentHeightM - 0.1),
          Math.max(0, currentHeightM - 0.06),
          Math.max(0, currentHeightM - 0.02),
          currentHeightM,
        ];

  const chartY = (m: number) => 150 - (Math.min(Math.max(m, 0), GAUGE_MAX) / GAUGE_MAX) * 136;
  const nowX = 245;
  const endX = 330;

  const historyPoints = samples
    .map((val, idx) => {
      const x = 36 + (idx / (samples.length - 1)) * (nowX - 36);
      const y = chartY(val);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const trendText =
    Math.abs(ratePerHourM) < 0.02
      ? "→ Steady"
      : ratePerHourM > 0
        ? `↗ Rising`
        : `↘ Falling`;

  return (
    <section className="flex flex-col gap-3.5 sm:gap-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h2 className="font-display text-lg font-semibold tracking-tight text-foreground sm:text-xl">
          Cagayan River · Buntun Bridge
        </h2>
        <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <span className="inline-block h-2 w-2 rounded-full bg-risk-safe" />
          <span>{updatedLabel}</span>
        </div>
      </div>

      {/* Top Status Banner */}
      <div
        className="panel flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:px-6 sm:py-5"
        style={{
          borderColor: status.color,
          background: `linear-gradient(120deg, color-mix(in oklch, ${status.color} 14%, var(--color-panel)) 0%, var(--color-panel) 65%)`,
        }}
      >
        <div className="flex items-center gap-3.5 sm:gap-4">
          <div
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2"
            style={{
              borderColor: status.color,
              color: status.color,
              background: `color-mix(in oklch, ${status.color} 15%, transparent)`,
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          <div>
            <div
              className="font-display text-xl font-bold tracking-wide sm:text-2xl"
              style={{ color: status.color }}
            >
              {status.label}
            </div>
            <p className="text-xs text-muted-foreground sm:text-sm">{status.desc}</p>
          </div>
        </div>

        {/* Key Metrics */}
        <div className="grid grid-cols-3 gap-4 border-t border-border/60 pt-3 sm:flex sm:items-center sm:gap-7 sm:border-t-0 sm:pt-0">
          <div>
            <div className="font-display text-lg font-bold text-foreground sm:text-xl">
              {currentHeightM.toFixed(2)} m
            </div>
            <div className="text-[11px] text-muted-foreground">Current height</div>
          </div>
          <div>
            <div className="font-display text-lg font-bold text-foreground sm:text-xl">
              {trendText}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {ratePerHourM >= 0 ? `+${ratePerHourM.toFixed(2)}` : ratePerHourM.toFixed(2)} m/hr
            </div>
          </div>
          <div>
            <div className="font-display text-lg font-bold text-foreground sm:text-xl">
              {Math.round(riverFlowCms)} m³/s
            </div>
            <div className="text-[11px] text-muted-foreground">River flow</div>
          </div>
        </div>
      </div>

      {/* Middle Row: Vertical Gauge + 24h Trend & 6h Forecast */}
      <div className="grid grid-cols-1 gap-3.5 sm:gap-4 lg:grid-cols-[310px_1fr]">
        {/* Left Card: Water level now */}
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <div className="text-sm font-bold text-foreground">Water level now</div>

          <svg viewBox="0 0 260 190" className="my-2 w-full overflow-visible" aria-label={`River level ${currentHeightM.toFixed(2)} meters`}>
            {/* Scale Labels */}
            <text x="26" y="20" textAnchor="end" className="fill-muted-foreground text-[11px] font-bold">14</text>
            <text x="26" y={gaugeY(11) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] font-bold">11</text>
            <text x="26" y="172" textAnchor="end" className="fill-muted-foreground text-[11px] font-bold">0</text>

            {/* Threshold Color Zones */}
            <rect x="34" y={gaugeY(14)} width="34" height={gaugeY(13) - gaugeY(14)} rx="3" fill="var(--color-risk-critical)" />
            <rect x="34" y={gaugeY(13)} width="34" height={gaugeY(12) - gaugeY(13)} fill="var(--color-risk-danger)" />
            <rect x="34" y={gaugeY(12)} width="34" height={gaugeY(11) - gaugeY(12)} fill="var(--color-risk-warn)" />
            <rect x="34" y={gaugeY(11)} width="34" height={170 - gaugeY(11)} rx="3" fill="var(--color-risk-safe)" fillOpacity="0.28" />

            {/* Live Water Fill */}
            <rect
              x="34"
              y={currentY}
              width="34"
              height={Math.max(4, 170 - currentY)}
              rx="3"
              fill="#38bdf8"
            />

            {/* Zone Labels */}
            <text x="78" y={gaugeY(13.5) + 4} fill="var(--color-risk-critical)" className="text-[11px] font-extrabold">CRITICAL 13 m</text>
            <text x="78" y={gaugeY(12.5) + 4} fill="var(--color-risk-danger)" className="text-[11px] font-extrabold">ALARM 12 m</text>
            <text x="78" y={gaugeY(11.4) + 4} fill="var(--color-risk-warn)" className="text-[11px] font-extrabold">ALERT 11 m</text>
            <text x="78" y={gaugeY(7.5)} fill="var(--color-risk-safe)" className="text-[11px] font-extrabold">NORMAL</text>

            {/* Pointer Tag for Current Reading */}
            <g transform={`translate(76, ${currentY - 12})`}>
              <polygon points="0,12 10,0 74,0 74,24 10,24" fill="var(--color-foreground)" />
              <text x="42" y="16" textAnchor="middle" fill="var(--color-background)" className="text-[12px] font-extrabold">
                {currentHeightM.toFixed(2)} m
              </text>
            </g>
          </svg>

          <p className="text-xs text-muted-foreground">
            {currentHeightM < ALERT_M
              ? `${(ALERT_M - currentHeightM).toFixed(2)} m to go before the Alert level.`
              : "Alert threshold reached."}
          </p>
        </div>

        {/* Right Card: Trend and 6-hour forecast */}
        <div className="panel flex flex-col justify-between p-4 sm:p-5">
          <div className="text-sm font-bold text-foreground">Trend and 6-hour forecast</div>

          <svg viewBox="0 0 430 185" className="my-2 w-full overflow-visible" aria-label="24-hour trend and 6-hour river forecast">
            {/* Band Backgrounds */}
            <rect x="36" y={chartY(14)} width={endX - 36} height={chartY(13) - chartY(14)} fill="var(--color-risk-critical)" fillOpacity="0.25" />
            <rect x="36" y={chartY(13)} width={endX - 36} height={chartY(12) - chartY(13)} fill="var(--color-risk-danger)" fillOpacity="0.22" />
            <rect x="36" y={chartY(12)} width={endX - 36} height={chartY(11) - chartY(12)} fill="var(--color-risk-warn)" fillOpacity="0.22" />
            <rect x="36" y={chartY(11)} width={endX - 36} height={150 - chartY(11)} fill="var(--color-risk-safe)" fillOpacity="0.16" />

            {/* Y-Axis Ticks */}
            <text x="28" y={chartY(8) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] font-bold">8</text>
            <text x="28" y={chartY(4) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] font-bold">4</text>
            <text x="28" y="153" textAnchor="end" className="fill-muted-foreground text-[11px] font-bold">0</text>

            {/* Right Zone Labels */}
            <text x={endX + 8} y={chartY(13.5) + 4} fill="var(--color-risk-critical)" className="text-[11px] font-bold">Critical 13 m</text>
            <text x={endX + 8} y={chartY(12.5) + 4} fill="var(--color-risk-danger)" className="text-[11px] font-bold">Alarm 12 m</text>
            <text x={endX + 8} y={chartY(11.4) + 4} fill="var(--color-risk-warn)" className="text-[11px] font-bold">Alert 11 m</text>
            <text x={endX + 8} y={chartY(6.5)} fill="var(--color-risk-safe)" className="text-[11px] font-bold">Normal</text>

            {/* Vertical "Now" Marker */}
            <line
              x1={nowX}
              y1={chartY(14)}
              x2={nowX}
              y2="150"
              stroke="var(--color-foreground)"
              strokeOpacity="0.4"
              strokeDasharray="3 3"
            />

            {/* Measured Solid Line (24h -> Now) */}
            <polyline
              fill="none"
              stroke="#38bdf8"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={historyPoints}
            />

            {/* Forecast Dashed Line (Now -> +6h) */}
            <line
              x1={nowX}
              y1={chartY(currentHeightM)}
              x2={endX}
              y2={chartY(projectedHeightM)}
              stroke="#38bdf8"
              strokeWidth="3"
              strokeDasharray="6 5"
              strokeLinecap="round"
            />

            {/* Current Point Glow & Callout */}
            <circle cx={nowX} cy={chartY(currentHeightM)} r="8" fill="#38bdf8" fillOpacity="0.3" />
            <circle cx={nowX} cy={chartY(currentHeightM)} r="4.5" fill="white" stroke="#0284c7" strokeWidth="2.5" />
            <text
              x={nowX}
              y={chartY(currentHeightM) - 13}
              textAnchor="middle"
              className="fill-foreground text-[12px] font-extrabold"
            >
              {currentHeightM.toFixed(2)} m
            </text>
            <text
              x={(nowX + endX) / 2}
              y={chartY(projectedHeightM) + 17}
              textAnchor="middle"
              fill="#38bdf8"
              className="text-[11px] font-bold"
            >
              Forecast
            </text>

            {/* X-Axis Labels */}
            <text x="36" y="172" className="fill-muted-foreground text-[11px] font-semibold">24 h ago</text>
            <text x={nowX} y="172" textAnchor="middle" className="fill-foreground text-[11px] font-extrabold">Now</text>
            <text x={endX} y="172" textAnchor="end" className="fill-muted-foreground text-[11px] font-semibold">+6 h</text>
          </svg>

          <p className="text-xs text-muted-foreground">
            Solid line: measured. Dashed line: 6-hour forecast.
          </p>
        </div>
      </div>

      {/* Bottom Card: Street vs. river Cross-Section */}
      <div className="panel flex flex-col justify-between p-4 sm:p-5 lg:max-w-[660px]">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-bold text-foreground">
            Street vs. river ({locationName})
          </div>
          <span className="font-mono text-xs text-muted-foreground">AMSL Elevation</span>
        </div>

        <svg viewBox="0 0 460 155" className="my-2 w-full" aria-label={`Street at ${streetElevationM}m versus river at ${riverElevationM}m`}>
          {/* Ground Bank & Channel Cutout */}
          <polygon
            points="12,42 135,42 172,110 296,110 333,42 448,42 448,142 12,142"
            fill="var(--color-muted)"
          />

          {/* Road Surface Highlight on Left Bank */}
          <line x1="12" y1="42" x2="135" y2="42" stroke="var(--color-foreground)" strokeOpacity="0.45" strokeWidth="4" />
          <text x="20" y="32" className="fill-foreground text-[11px] font-extrabold">
            Street {streetElevationM.toFixed(1)} m above sea
          </text>

          {/* Dashed Reference Line at Street Level Across Channel */}
          <line
            x1="135"
            y1="42"
            x2="448"
            y2="42"
            stroke={isClear ? "var(--color-risk-safe)" : "var(--color-risk-danger)"}
            strokeWidth="2"
            strokeDasharray="5 4"
          />

          {/* River Water Polygon Inside Channel */}
          <polygon
            points="154,78 314,78 296,110 172,110"
            fill="#38bdf8"
          />
          <text x="234" y="98" textAnchor="middle" fill="#082f49" className="text-[11px] font-extrabold">
            River {riverElevationM.toFixed(2)} m above sea
          </text>

          {/* Clearance Vertical Double Arrow */}
          <line
            x1="184"
            y1="45"
            x2="184"
            y2="75"
            stroke="var(--color-foreground)"
            strokeWidth="1.8"
          />
          <polygon points="184,43 180,49 188,49" fill="var(--color-foreground)" />
          <polygon points="184,77 180,71 188,71" fill="var(--color-foreground)" />

          {/* Clearance Pill Badge */}
          <g transform="translate(194, 49)">
            <rect
              x="0"
              y="0"
              width="124"
              height="22"
              rx="11"
              fill={isClear ? "color-mix(in oklch, var(--color-risk-safe) 22%, var(--color-panel))" : "color-mix(in oklch, var(--color-risk-danger) 22%, var(--color-panel))"}
              stroke={isClear ? "var(--color-risk-safe)" : "var(--color-risk-danger)"}
              strokeWidth="1.5"
            />
            <text
              x="62"
              y="15"
              textAnchor="middle"
              fill={isClear ? "var(--color-risk-safe)" : "var(--color-risk-danger)"}
              className="text-[11px] font-extrabold"
            >
              {isClear ? `${clearanceM.toFixed(2)} m clearance` : `${Math.abs(clearanceM).toFixed(2)} m over street!`}
            </text>
          </g>

          <text x="22" y="133" className="fill-muted-foreground text-[10px] font-semibold">
            Sea level reference (not to scale)
          </text>
        </svg>

        <p className="text-xs text-muted-foreground">
          {isClear
            ? `Street stays dry unless the river rises ${clearanceM.toFixed(2)} m above its projected height.`
            : "Projected river level exceeds street ground elevation."}
        </p>
      </div>
    </section>
  );
}