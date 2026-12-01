import { createServerFn } from "@tanstack/react-start";
import { noahStatusForRegion, noahStatusFromAdvisory, type NoahStatus } from "./threat";

/**
 * Live NOAH-equivalent status — replaces the deterministic timer mock.
 *
 * PAGASA's official flood page embeds its General Flood Advisory panel from
 * panahon.gov.ph; that panel is powered by a CAP alert feed which we read
 * directly:
 *
 *   1. GET the advisory panel page — carries the CSRF meta token + session cookie
 *   2. GET /api/v1/cap-alerts?token=… — active CAP alerts as JSON
 *   3. `noahStatusForRegion` — flood advisories mentioning Cagayan / Region II,
 *      classified CRITICAL / WARNING / NORMAL
 *
 * The identical Python implementation lives in the FastAPI backend
 * deliverable (noah-scraper/noah_scraper.py). Any failure returns
 * `{ ok: false }`; the client falls back to the deterministic mock.
 */

const ADVISORY_IFRAME = "https://panahon.gov.ph/?trg=iframe&req=public-alerts.gfa";
const CAP_ALERTS_API = "https://panahon.gov.ph/api/v1/cap-alerts";

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36 HydroCast/1.0";

const CACHE_TTL_MS = 5 * 60_000;

export interface NoahAdvisory {
  subtype: string | null;
  headline: string | null;
  issuedAt: string | null;
  status: NoahStatus;
}

export interface NoahLiveResult {
  ok: boolean;
  status: NoahStatus;
  advisories: NoahAdvisory[];
  fetchedAt: string;
  error?: string;
}

interface CachedEntry {
  at: number;
  result: NoahLiveResult;
}

let cache: CachedEntry | null = null;

function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

interface CapAlert {
  event?: string;
  type?: string;
  subtype?: string;
  headline?: string;
  message?: string;
  issued_date?: string;
}

function collectCookies(headers: Headers): string {
  const setCookies =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get("set-cookie") ?? ""].filter(Boolean);
  return setCookies
    .map((c) => c.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
}

async function fetchCsrf(): Promise<{ token: string; cookie: string }> {
  const res = await fetch(ADVISORY_IFRAME, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
    signal: timeoutSignal(20_000),
  });
  if (!res.ok) throw new Error(`Advisory panel returned ${res.status}`);
  const html = await res.text();
  const m = /csrf-token"\s+content="([^"]+)"/.exec(html);
  if (!m) throw new Error("CSRF token not found in the advisory panel");
  return { token: m[1], cookie: collectCookies(res.headers) };
}

async function fetchCapAlerts(token: string, cookie: string): Promise<CapAlert[]> {
  const res = await fetch(`${CAP_ALERTS_API}?token=${encodeURIComponent(token)}`, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
      Referer: ADVISORY_IFRAME,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    signal: timeoutSignal(30_000),
  });
  if (!res.ok) throw new Error(`CAP alert feed returned ${res.status}`);
  const payload = (await res.json()) as { success?: boolean; data?: { alert_data?: CapAlert[] } };
  if (!payload.success) throw new Error("CAP alert feed reported failure");
  return payload.data?.alert_data ?? [];
}

function stripHtml(raw: string): string {
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export const getNoahStatus = createServerFn({ method: "GET" }).handler(async (): Promise<NoahLiveResult> => {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.result;

  let result: NoahLiveResult;
  try {
    const { token, cookie } = await fetchCsrf();
    const alerts = await fetchCapAlerts(token, cookie);
    const floods = alerts.filter(
      (a) =>
        (a.type ?? "").toUpperCase() === "FLOOD" ||
        /general flood advisory/i.test(a.subtype ?? ""),
    );
    const advisories = floods.map((a) => {
      const subtype = a.subtype ?? null;
      const message = a.message ? stripHtml(a.message) : null;
      const headline = a.headline ? stripHtml(a.headline) : null;
      return {
        subtype,
        headline,
        message,
        issuedAt: a.issued_date ?? null,
        status: noahStatusFromAdvisory(subtype ?? "", `${message ?? ""} ${headline ?? ""}`),
      };
    });
    const { status, matched } = noahStatusForRegion(advisories);
    result = {
      ok: true,
      status,
      advisories: advisories
        .filter((a) => matched.includes(a))
        .map(({ message: _m, ...rest }) => rest),
      fetchedAt: new Date().toISOString(),
    };
  } catch (e: unknown) {
    result = {
      ok: false,
      status: "NORMAL",
      advisories: [],
      fetchedAt: new Date().toISOString(),
      error: e instanceof Error ? e.message : String(e),
    };
  }

  cache = { at: Date.now(), result };
  return result;
});
