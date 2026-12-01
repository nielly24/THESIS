<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Technical decisions

- The Flood Threat Index (`src/lib/threat.ts` + `src/routes/threat.tsx`) is a deterministic weighted algorithm — Open-Meteo rain 30%, Project NOAH 15%, PAGASA 15%, ESP32 depth 40%. The user explicitly banned ML/deep-learning placeholders in this feature; keep it ML-free.
- NOAH is live via `getNoahStatus` in `src/lib/noah.functions.ts` (panahon.gov.ph advisory panel CSRF → CAP alert feed → `noahStatusForRegion` keyword classifier in `threat.ts`); the deterministic mock is only the fallback when the chain fails. An identical Python scraper for the user's separate FastAPI backend lives in `/mnt/documents/noah-scraper/`. Open-Meteo and PAGASA (pubfiles bulletin index → pagasa.chlod.net parser → `cagayanSignal`, via `getPagasaSignal` in `src/lib/pagasa.functions.ts`) are also real live fetches with mock fallbacks.
- The threat-index weights and thresholds are covered by `src/lib/threat.test.ts` (vitest); update the tests when weights change.
- Telemetry ingestion: gateways/ESP32 POST readings to the public route `src/routes/api/public/gateway/upload.ts` (auth = gateway `api_key` via `x-api-key` header or body; service-role client loaded inside the handler). Readings land in `public.telemetry` (public SELECT; no write policies — inserts only happen through the verified endpoint). The dashboard prefers real `telemetry` rows from the last 24h and falls back to the in-browser mock generator only for nodes with no readings; the 6h forecast is client-computed from the latest reading until a real ML pipeline replaces it.
- The public dashboard reads `public.nodes` anonymously via an `anon` SELECT policy; `gateways` stays owner/admin-only (it holds API keys), and `listGateways` returns `[]` on RLS denial for signed-out visitors.
- Flood alerts are in-app only and computed in the browser (`src/lib/alerts.ts`, tested): a node 6h forecast of danger/critical OR a Threat Index above the HIGH band triggers them; shown via the header bell + toasts for signed-in users. Why: no email/push infra; reuses existing deterministic logic.
