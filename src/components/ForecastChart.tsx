import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Filler,
  Legend,
  TimeScale,
} from "chart.js";
import { Line } from "react-chartjs-2";
import type { ChartOptions } from "chart.js";
import type { NodeStatus } from "@/lib/types";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler, Legend, TimeScale);

function toWaterLevel(distanceCm: number, baselineCm: number) {
  return Math.max(0, Math.round((baselineCm - distanceCm) * 10) / 10);
}

export function ForecastChart({ status }: { status: NodeStatus }) {
  const baseline = status.node.baseline_depth_cm;

  const history = [...(status.latest ? [] : []), ...arrayFromStatus(status).history];
  const forecast = arrayFromStatus(status).forecast;

  const labels = [...history.map((p) => new Date(p.t)), ...forecast.map((p) => new Date(p.t))];
  const historyLen = history.length;
  const totalLen = labels.length;

  const historyData = history.map((p) => toWaterLevel(p.v, baseline));
  const forecastData = [
    ...new Array(historyLen - 1).fill(null),
    // bridge point so lines connect
    historyLen > 0 ? toWaterLevel(history[historyLen - 1].v, baseline) : null,
    ...forecast.map((p) => toWaterLevel(p.v, baseline)),
  ];

  // Pad history to match total length
  const historyPadded = [...historyData, ...new Array(totalLen - historyLen).fill(null)];

  const data = {
    labels,
    datasets: [
      {
        label: "Actual (24h)",
        data: historyPadded,
        borderColor: "oklch(0.78 0.14 200)",
        backgroundColor: "oklch(0.78 0.14 200 / 0.15)",
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.3,
        fill: true,
      },
      {
        label: "Forecast (6h)",
        data: forecastData,
        borderColor: "oklch(0.78 0.17 65)",
        backgroundColor: "oklch(0.78 0.17 65 / 0.1)",
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 3,
        pointHoverRadius: 5,
        pointBackgroundColor: "oklch(0.78 0.17 65)",
        tension: 0.3,
        fill: false,
      },
    ],
  };

  const options: ChartOptions<"line"> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: {
        labels: {
          color: "oklch(0.72 0.02 245)",
          font: { family: "Inter", size: 11 },
          boxWidth: 10,
          boxHeight: 10,
        },
      },
      tooltip: {
        backgroundColor: "oklch(0.22 0.035 250)",
        borderColor: "oklch(0.32 0.04 250)",
        borderWidth: 1,
        titleColor: "oklch(0.96 0.01 240)",
        bodyColor: "oklch(0.85 0.01 240)",
        titleFont: { family: "Inter", size: 12, weight: 600 },
        bodyFont: { family: "JetBrains Mono", size: 11 },
        callbacks: {
          label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y} cm`,
        },
      },
    },
    scales: {
      x: {
        ticks: {
          color: "oklch(0.72 0.02 245)",
          font: { family: "JetBrains Mono", size: 10 },
          maxRotation: 0,
          callback(_, index) {
            const d = labels[index];
            if (!d) return "";
            return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          },
        },
        grid: { color: "oklch(0.28 0.03 250 / 0.5)" },
      },
      y: {
        title: {
          display: true,
          text: "Water level (cm)",
          color: "oklch(0.72 0.02 245)",
          font: { family: "Inter", size: 11 },
        },
        ticks: {
          color: "oklch(0.72 0.02 245)",
          font: { family: "JetBrains Mono", size: 10 },
        },
        grid: { color: "oklch(0.28 0.03 250 / 0.5)" },
      },
    },
  };

  return (
    <div className="h-64 w-full">
      <Line data={data} options={options} />
    </div>
  );
}

function arrayFromStatus(status: NodeStatus) {
  const history: { t: string; v: number }[] = [];
  // We infer from telemetry passed by parent through a separate hook; but here we accept
  // status only carrying latest. Parent supplies telemetry via context prop separately.
  const anyStatus = status as unknown as { _telemetry?: { timestamp: string; water_distance_cm: number }[] };
  if (anyStatus._telemetry) {
    for (const t of anyStatus._telemetry) history.push({ t: t.timestamp, v: t.water_distance_cm });
  }
  const forecast = status.forecasts.map((f) => ({
    t: f.target_forecast_timestamp,
    v: f.predicted_water_distance_cm,
  }));
  return { history, forecast };
}
