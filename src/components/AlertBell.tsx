import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useFloodAlerts } from "@/hooks/useFloodAlerts";

export function AlertBell() {
  const alerts = useFloodAlerts();
  const [open, setOpen] = useState(false);
  const seen = useRef(new Set<string>());
  const containerRef = useRef<HTMLDivElement>(null);

  // Pop a toast the first time each alert appears in this session.
  useEffect(() => {
    for (const a of alerts) {
      if (seen.current.has(a.id)) continue;
      seen.current.add(a.id);
      (a.severity === "critical" ? toast.error : toast.warning)(a.title, {
        description: a.detail,
        duration: 10000,
      });
    }
  }, [alerts]);

  // Close popover when tapping outside
  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent | TouchEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
    };
  }, [open]);

  const critical = alerts.some((a) => a.severity === "critical");
  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={`Flood alerts (${alerts.length})`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-md border border-border p-1.5 hover:bg-panel-elevated"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {alerts.length > 0 && (
          <span
            className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold text-primary-foreground"
            style={{
              background: critical
                ? "var(--color-risk-critical)"
                : "var(--color-risk-danger)",
            }}
          >
            {alerts.length}
          </span>
        )}
      </button>

      {open && (
        <div className="panel fixed inset-x-3.5 top-16 z-[1000] max-h-[70vh] overflow-y-auto p-3.5 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 sm:p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Flood alerts · next 6h
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-panel-elevated hover:text-foreground sm:hidden"
            >
              Close
            </button>
          </div>

          {alerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No projected flooding right now.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {alerts.map((a) => (
                <li
                  key={a.id}
                  className="rounded-md border-l-2 bg-panel-elevated/60 p-2"
                  style={{
                    borderColor:
                      a.severity === "critical"
                        ? "var(--color-risk-critical)"
                        : "var(--color-risk-danger)",
                  }}
                >
                  <div className="text-sm font-medium">{a.title}</div>
                  <div className="text-xs text-muted-foreground">{a.detail}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}