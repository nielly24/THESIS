import { createServerFn } from "@tanstack/react-start";
import { cagayanSignal, isBulletinFresh, type PagasaSignals } from "./threat";

/**
 * Live PAGASA typhoon signal for Tuguegarao City.
 *
 * Chain (all public, key-free):
 *   1. PAGASA pubfiles directory listing — newest Tropical Cyclone Bulletin PDF
 *   2. PAGASA Parser web service — parses that PDF into structured JSON
 *   3. `cagayanSignal` — highest TCWS covering Tuguegarao / Cagayan
 *
 * Any failure returns `{ ok: false }`; the client falls back to the mock cycle.
 */

const PUBFILES_TCB = "https://pubfiles.pagasa.dost.gov.ph/tamss/weather/bulletin/";
const PARSER_BASE = "https://pagasa.chlod.net/api/v1";

const INDEX_TTL_MS = 5 * 60_000;

export interface PagasaLiveResult {
  ok: boolean;
  /** Signal number for Tuguegarao (0 = no signal covering the city). */
  signal: number;
  /** e.g. "TROPICAL CYCLONE BULLETIN NR. 17F for Typhoon ROSAL (CHAMPI)" */
  title: string | null;
  bulletinNo: number | null;
  cycloneName: string | null;
  issuedAt: string | null;
  isFinal: boolean;
  summary: string | null;
  /** True when the newest bulletin was issued within the last 48 h. */
  fresh: boolean;
  error?: string;
}

interface CachedEntry {
  at: number;
  result: PagasaLiveResult;
}

// Best-effort isolate cache so page refreshes don't re-hit PAGASA every time.
let cache: CachedEntry | null = null;

function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/** Directory dates look like "24-Oct-2026". */
function parseDirDate(raw: string): number {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(raw.trim());
  if (!m) return 0;
  const month = MONTHS[m[2]];
  if (month === undefined) return 0;
  return Date.UTC(Number(m[3]), month, Number(m[1]));
}

async function newestBulletinFile(): Promise<string | null> {
  const res = await fetch(PUBFILES_TCB, {
    headers: { "User-Agent": "HydroCast/1.0 (flood early warning dashboard)" },
    signal: timeoutSignal(15_000),
  });
  if (!res.ok) throw new Error(`PAGASA pubfiles index returned ${res.status}`);
  const html = await res.text();
  const entry = /href="(TCB%23[^"]+\.pdf)">[^<]*<\/a>\s+(\d{2}-[A-Za-z]{3}-\d{4})/g;
  let best: { file: string; date: number } | null = null;
  for (const match of html.matchAll(entry)) {
    const date = parseDirDate(match[2]);
    if (date && (!best || date > best.date)) best = { file: match[1], date };
  }
  return best?.file ?? null;
}

interface ParserBulletin {
  error?: boolean;
  bulletin?: {
    active?: boolean;
    info?: {
      title?: string;
      count?: number;
      final?: boolean;
      issued?: string;
      summary?: string | null;
    };
    cyclone?: { name?: string; internationalName?: string };
    signals?: PagasaSignals;
  };
}

async function parseBulletin(file: string): Promise<ParserBulletin> {
  const url = `${PARSER_BASE}/bulletin/parse/${file}`;
  let res = await fetch(url, { signal: timeoutSignal(30_000) });
  if (res.status === 412) {
    // Not cached yet — ask the service to download the PDF, then re-parse.
    await fetch(`${PARSER_BASE}/bulletin/download/${file}`, { signal: timeoutSignal(60_000) });
    res = await fetch(url, { signal: timeoutSignal(30_000) });
  }
  if (!res.ok) throw new Error(`PAGASA parser returned ${res.status}`);
  return (await res.json()) as ParserBulletin;
}

export const getPagasaSignal = createServerFn({ method: "GET" }).handler(async (): Promise<PagasaLiveResult> => {
  if (cache && Date.now() - cache.at < INDEX_TTL_MS) return cache.result;

  let result: PagasaLiveResult;
  try {
    const file = await newestBulletinFile();
    if (!file) throw new Error("No tropical cyclone bulletins published");

    const parsed = await parseBulletin(file);
    const b = parsed.bulletin;
    if (!b?.info) throw new Error(parsed.error ? "PAGASA parser reported an error" : "Unparseable bulletin payload");

    const issuedAt = b.info.issued ?? null;
    const fresh = issuedAt ? isBulletinFresh(issuedAt) : false;
    result = {
      ok: true,
      signal: fresh && b.signals ? cagayanSignal(b.signals) : 0,
      title: b.info.title ?? null,
      bulletinNo: b.info.count ?? null,
      cycloneName: b.cyclone?.name ?? null,
      issuedAt,
      isFinal: b.info.final ?? false,
      summary: b.info.summary ?? null,
      fresh,
    };
  } catch (e: unknown) {
    result = { ok: false, signal: 0, title: null, bulletinNo: null, cycloneName: null, issuedAt: null, isFinal: false, summary: null, fresh: false, error: e instanceof Error ? e.message : String(e) };
  }

  cache = { at: Date.now(), result };
  return result;
});
