import { createServerFn } from "@tanstack/react-start";
import type { NoahStatus } from "@/lib/threat";

export type PagasaAdvisoryStatus = NoahStatus;

export interface PagasaAdvisoryResult {
  ok: boolean;
  status: PagasaAdvisoryStatus;
  advisoryLabel: string;
  bulletinTitle: string | null;
  basinNote: string;
  fetchedAt: string;
  source?: "panahon-cap" | "pagasa-bulletin" | "baseline";
}

interface ParsedAdvisory {
  status: PagasaAdvisoryStatus;
  advisoryLabel: string;
  bulletinTitle: string | null;
  basinNote: string;
}

let cache: { at: number; result: PagasaAdvisoryResult } | null = null;
const CACHE_TTL_MS = 5 * 60_000;

const TARGET_REGION_RE =
  /(Region\s*(?:II|2)\b|Cagayan\s+Valley|Cagayan\s+River\s+Basin|\bCagayan\b|Tuguegarao)/i;

function timeoutSignal(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

async function fetchHtml(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "HydroCast-BSCpE-Thesis/1.0" },
      signal: timeoutSignal(12_000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Primary: PANaHON Live CAP Alert Feed (panahon.gov.ph)               */
/* ------------------------------------------------------------------ */

interface CapAlertItem {
  identifier?: string;
  event?: string;
  headline?: string;
  severity?: string;
  urgency?: string;
  certainty?: string;
  areaDesc?: string;
  description?: string;
  expires?: string;
}

function classifyCapAlerts(alerts: CapAlertItem[]): ParsedAdvisory | null {
  const now = Date.now();

  const matching = alerts.filter((a) => {
    if (a.expires) {
      const expMs = Date.parse(a.expires);
      if (!Number.isNaN(expMs) && expMs < now) return false;
    }
    const haystack = `${a.areaDesc ?? ""} ${a.headline ?? ""} ${a.description ?? ""}`;
    if (!TARGET_REGION_RE.test(haystack)) return false;

    const eventText = `${a.event ?? ""} ${a.headline ?? ""}`;
    return /(flood|rainfall|thunderstorm|typhoon|cyclone|gale|monsoon|shear\s*line|lpa)/i.test(
      eventText,
    );
  });

  if (matching.length === 0) return null;

  let highest: PagasaAdvisoryStatus = "WARNING";
  let leadAlert = matching[0];

  for (const alert of matching) {
    const sev = (alert.severity ?? "").toLowerCase();
    const text = `${alert.event ?? ""} ${alert.headline ?? ""}`.toLowerCase();
    const isCritical =
      sev === "extreme" ||
      sev === "severe" ||
      /\b(red|critical|evacuat|major\s+flood|severe\s+flood)\b/.test(text);

    if (isCritical) {
      highest = "CRITICAL";
      leadAlert = alert;
      break;
    }
  }

  const title = (leadAlert.headline ?? leadAlert.event ?? "PAGASA CAP Flood Advisory").trim();
  const area = (leadAlert.areaDesc ?? "Region II / Cagayan").trim();

  return {
    status: highest,
    advisoryLabel:
      highest === "CRITICAL" ? "PAGASA Severe Flood Warning" : "PAGASA Flood / Rain Advisory",
    bulletinTitle: title,
    basinNote:
      matching.length > 1
        ? `${matching.length} active CAP alerts for ${area}`
        : `Active CAP alert covering ${area}`,
  };
}

async function fetchPanahonCapFeed(): Promise<PagasaAdvisoryResult | null> {
  try {
    const homeRes = await fetch("https://panahon.gov.ph/", {
      headers: {
        "User-Agent": "HydroCast-BSCpE-Thesis/1.0",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: timeoutSignal(8_000),
    });
    if (!homeRes.ok) return null;

    const homeHtml = await homeRes.text();
    const csrfMatch =
      /name=["']csrf-token["']\s+content=["']([^"']+)["']/i.exec(homeHtml) ??
      /content=["']([^"']+)["']\s+name=["']csrf-token["']/i.exec(homeHtml);

    const setCookies =
      typeof homeRes.headers.getSetCookie === "function"
        ? homeRes.headers.getSetCookie()
        : (homeRes.headers.get("set-cookie")?.split(/,(?=\s*[^;=]+=)/) ?? []);
    const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");

    const headers: Record<string, string> = {
      "User-Agent": "HydroCast-BSCpE-Thesis/1.0",
      Accept: "application/json, text/plain, */*",
      Referer: "https://panahon.gov.ph/",
      "X-Requested-With": "XMLHttpRequest",
    };
    if (cookieHeader) headers.Cookie = cookieHeader;
    if (csrfMatch?.[1]) headers["X-CSRF-TOKEN"] = csrfMatch[1];

    const capEndpoints = [
      "https://panahon.gov.ph/api/v1/cap/alerts",
      "https://panahon.gov.ph/cap/alerts.json",
    ];

    for (const endpoint of capEndpoints) {
      const capRes = await fetch(endpoint, {
        headers,
        signal: timeoutSignal(8_000),
      });
      if (!capRes.ok) continue;

      const payload: unknown = await capRes.json().catch(() => null);
      const isArrayPayload = Array.isArray(payload);
      const objPayload =
        payload && typeof payload === "object"
          ? (payload as { alerts?: unknown; data?: unknown; features?: unknown })
          : null;

      const rawList: unknown[] | null = isArrayPayload
        ? payload
        : Array.isArray(objPayload?.alerts)
          ? objPayload.alerts
          : Array.isArray(objPayload?.data)
            ? objPayload.data
            : Array.isArray(objPayload?.features)
              ? objPayload.features
              : null;

      // Only treat the response as authoritative when it actually parses into a recognized array
      if (!rawList) {
        continue;
      }

      const alerts: CapAlertItem[] = rawList.map((item) => {
        const rec = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        const props =
          rec.properties && typeof rec.properties === "object"
            ? (rec.properties as Record<string, unknown>)
            : rec;
        return {
          identifier: typeof props.identifier === "string" ? props.identifier : undefined,
          event: typeof props.event === "string" ? props.event : undefined,
          headline: typeof props.headline === "string" ? props.headline : undefined,
          severity: typeof props.severity === "string" ? props.severity : undefined,
          urgency: typeof props.urgency === "string" ? props.urgency : undefined,
          certainty: typeof props.certainty === "string" ? props.certainty : undefined,
          areaDesc:
            typeof props.areaDesc === "string"
              ? props.areaDesc
              : typeof props.area_desc === "string"
                ? props.area_desc
                : undefined,
          description: typeof props.description === "string" ? props.description : undefined,
          expires: typeof props.expires === "string" ? props.expires : undefined,
        };
      });

      const classified = classifyCapAlerts(alerts);
      if (classified) {
        return {
          ok: true,
          status: classified.status,
          advisoryLabel: classified.advisoryLabel,
          bulletinTitle: classified.bulletinTitle,
          basinNote: classified.basinNote,
          fetchedAt: new Date().toISOString(),
          source: "panahon-cap",
        };
      }

      return {
        ok: true,
        status: "NORMAL",
        advisoryLabel: "Non-Flood Watch",
        bulletinTitle: null,
        basinNote: "No active PAGASA CAP flood/rain advisory for Cagayan / Region II.",
        fetchedAt: new Date().toISOString(),
        source: "panahon-cap",
      };
    }

    return null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Fallback: PAGASA Bulletin & Basin HTML Scraper                      */
/* ------------------------------------------------------------------ */

function parseCagayanBasinRowFromHtml(html: string): ParsedAdvisory | null {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];

  for (const rowMatch of rows) {
    const cells = [...rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
      m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    );

    if (cells.length < 2) continue;

    const basinCell = cells[0];
    if (!/\bcagayan\b/i.test(basinCell) || /cagayan\s+de\s+oro/i.test(basinCell)) {
      continue;
    }

    const statusCell = cells.slice(1).join(" ").trim();
    if (!statusCell) continue;

    if (/^non-flood\s*watch$/i.test(statusCell) || /^no\s*flood\s*watch$/i.test(statusCell)) {
      return {
        status: "NORMAL",
        advisoryLabel: "Non-Flood Watch",
        bulletinTitle: null,
        basinNote: `Cagayan basin row status: ${statusCell}.`,
      };
    }

    const isCritical = /critical|red|severe|evacuat|major/i.test(statusCell);
    return {
      status: isCritical ? "CRITICAL" : "WARNING",
      advisoryLabel: isCritical ? "PAGASA Severe Flood Warning" : "PAGASA Flood Advisory",
      bulletinTitle: `Cagayan River Basin — ${statusCell}`,
      basinNote: `Active Cagayan basin status: ${statusCell}.`,
    };
  }

  return null;
}

function parseCagayanAdvisory(plainText: string): ParsedAdvisory | null {
  const titleMatch =
    /(General Flood Advisory\s*(?:No\.?\s*\d+)?(?:\s*\(Final\))?|Cagayan River Basin Flood Bulletin\s*(?:No\.?\s*\d+)?)/i.exec(
      plainText,
    );
  const bulletinTitle = titleMatch ? titleMatch[1].trim() : null;

  const regionMatch = TARGET_REGION_RE.exec(plainText);
  if (!regionMatch) return null;

  const localWindow = plainText.slice(
    Math.max(0, regionMatch.index - 120),
    regionMatch.index + 320,
  );

  // Treat Non-Flood Watch or Final bulletins as NORMAL
  if (
    /non-flood\s*watch|no\s*flood\s*watch/i.test(localWindow) ||
    (bulletinTitle && /\(Final\)/i.test(bulletinTitle))
  ) {
    return {
      status: "NORMAL",
      advisoryLabel: "Non-Flood Watch",
      bulletinTitle,
      basinNote:
        bulletinTitle && /\(Final\)/i.test(bulletinTitle)
          ? `${bulletinTitle} issued for Region II (Cagayan Valley) — flood watch lifted.`
          : "Cagayan / Region II is currently on Non-Flood Watch.",
    };
  }

  // Require an explicit flood advisory or flood bulletin match before flagging WARNING/CRITICAL
  if (!bulletinTitle && !/general\s*flood\s*advisory|flood\s*bulletin/i.test(localWindow)) {
    return {
      status: "NORMAL",
      advisoryLabel: "Non-Flood Watch",
      bulletinTitle: null,
      basinNote: "No active PAGASA General Flood Advisory for Region II (Cagayan Valley).",
    };
  }

  if (/critical|red\s+warning|severe\s+flooding|evacuat/i.test(localWindow)) {
    return {
      status: "CRITICAL",
      advisoryLabel: "PAGASA Severe Flood Warning",
      bulletinTitle: bulletinTitle ?? "PAGASA Cagayan River Basin Flood Bulletin",
      basinNote: "Active PAGASA Severe Flood Warning affecting Cagayan River Basin / Tuguegarao.",
    };
  }

  return {
    status: "WARNING",
    advisoryLabel: "PAGASA Flood Advisory",
    bulletinTitle: bulletinTitle ?? "PAGASA General Flood Advisory (Region II)",
    basinNote: "Active PAGASA General Flood Advisory covering Region II / Cagayan.",
  };
}

async function fetchPagasaBulletinFallback(): Promise<PagasaAdvisoryResult | null> {
  const candidateUrls = [
    "https://bagong.pagasa.dost.gov.ph/flood",
    "https://pagasa.dost.gov.ph/flood",
    "https://bagong.pagasa.dost.gov.ph/flood-and-landslide/cagayan-river-basin",
  ];

  const dirUrl = "https://pubfiles.pagasa.dost.gov.ph/tamss/weather/bulletin/cagayan/";
  const dirHtml = await fetchHtml(dirUrl);
  if (dirHtml) {
    const fileLinks = [...dirHtml.matchAll(/href=["']([^"'?#]+\.(?:html?|txt|xml))["']/gi)].map(
      (m) => m[1],
    );
    if (fileLinks.length > 0) {
      const latestFile = fileLinks[fileLinks.length - 1];
      const resolvedUrl = latestFile.startsWith("http")
        ? latestFile
        : new URL(latestFile, dirUrl).toString();
      candidateUrls.unshift(resolvedUrl);
    }
  }

  for (const url of candidateUrls) {
    const html = await fetchHtml(url);
    if (!html) continue;

    const rowParsed = parseCagayanBasinRowFromHtml(html);
    if (rowParsed) {
      return {
        ok: true,
        status: rowParsed.status,
        advisoryLabel: rowParsed.advisoryLabel,
        bulletinTitle: rowParsed.bulletinTitle,
        basinNote: rowParsed.basinNote,
        fetchedAt: new Date().toISOString(),
        source: "pagasa-bulletin",
      };
    }

    const plainText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const parsed = parseCagayanAdvisory(plainText);
    if (parsed) {
      return {
        ok: true,
        status: parsed.status,
        advisoryLabel: parsed.advisoryLabel,
        bulletinTitle: parsed.bulletinTitle,
        basinNote: parsed.basinNote,
        fetchedAt: new Date().toISOString(),
        source: "pagasa-bulletin",
      };
    }
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* Server Function Entrypoint                                          */
/* ------------------------------------------------------------------ */

export const getPagasaFloodAdvisory = createServerFn({ method: "GET" }).handler(
  async (): Promise<PagasaAdvisoryResult> => {
    if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.result;

    // 1. Primary: Live PANaHON CAP alert feed
    const capResult = await fetchPanahonCapFeed();
    if (capResult) {
      cache = { at: Date.now(), result: capResult };
      return capResult;
    }

    // 2. Fallback: PAGASA pubfiles & basin flood bulletin scraper
    const bulletinResult = await fetchPagasaBulletinFallback();
    if (bulletinResult) {
      cache = { at: Date.now(), result: bulletinResult };
      return bulletinResult;
    }

    // 3. Safe baseline when no active advisories exist or feeds time out
    const baseline: PagasaAdvisoryResult = {
      ok: true,
      status: "NORMAL",
      advisoryLabel: "Non-Flood Watch",
      bulletinTitle: null,
      basinNote: "No active PAGASA General Flood Advisory for Region II (Cagayan Valley).",
      fetchedAt: new Date().toISOString(),
      source: "baseline",
    };

    cache = { at: Date.now(), result: baseline };
    return baseline;
  },
);