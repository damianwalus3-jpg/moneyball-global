# MONEYBALL GLOBAL 2.0

## Independent application

MONEYBALL GLOBAL is its own standalone web application, not a Lovable project or a Vercel deployment. Its production frontend runs on the existing Cloudflare Worker. The existing Supabase project is the app's backend for authentication and data; users interact through the app's single URL and do not need to open Supabase for normal use. Keep the existing repository, Worker and database. Do not create a second app/database or introduce paid APIs/provider keys without explicit approval.

Polish-language football data and prediction tracking application. The existing Supabase project remains the source of truth for authentication and data; the application frontend is hosted on the existing Cloudflare Worker.

## Stack

- React 19, TanStack Start and Vite
- Nitro production output for Cloudflare Workers
- Supabase Auth and Postgres with owner-scoped RLS
- Bun for dependency management and tests

## Main workflows

- Daily fixtures from all eligible geographic-European domestic senior men's league tiers, sourced from API-Football and filtered to exclude cups, international tournaments, women's, youth and reserve teams
- Prediction engine MONEYBALL GLOBAL 3.8 with explicit data coverage and missing-data reporting
- 1X2 probabilities, Double Chance derived from 1X2, and a separate Poisson goals model
- Three-leg coupon generation using only active-model or manual candidates above 75%
- Result settlement and coupon settlement
- Fixed €5 virtual analytical stake for every selected pick and generated coupon; the app does not place real-money bets
- First confirmed, unsuspended pre-match quote from an approved Belgian bookmaker is frozen per match/market/selection; later scans never replace the stored prediction price
- Tracking of bookmaker odds, gross potential return and settled net profit/loss when the required data is available
- CSV/JSON import, export and backup

The application must not fabricate missing xG, odds, lineups, injuries or match results. Missing data remains explicitly marked as unavailable.

## Model inputs and limits

The prediction engine can use verified match history, FootyNomad form, OpenMatchday/OpenFootball public results, ESPN public results and roster/injury endpoints for supported competitions, BeyondELO ratings, historical xG datasets (OpenPlay, StatsBomb Open Data, American Soccer Analysis), and market-derived fair probabilities from TipsAudit. These sources have different league coverage and update cadence; none is a complete global live xG or lineup feed.

- OpenPlay is a historical men's dataset with selected competitions; the current public snapshot is generated 2026-11-12 and its latest match date is 2026-08-12.
- StatsBomb Open Data contains selected historical competitions, not a current live feed.
- American Soccer Analysis covers selected North American leagues, not the European domestic schedule.
- OpenMatchday/OpenFootball primarily supply match results and form, not xG.
- FootyNomad supplies fixtures and form; ESPN roster data is not a confirmed matchday lineup.
- BeyondELO supplies team ratings, not xG.
- TipsAudit fair probabilities are market-derived inputs, not an independent xG model.
- MoviOdds currently supplies bet365 quotes; odds are distinct from model inputs.

Historical xG is used only when both teams have at least three eligible xG matches from the preceding 240 days. Missing xG, lineups, injuries and odds must remain explicitly unavailable. Probability temperature scaling is disabled until a reproducible, versioned out-of-sample calibration report is available. The displayed 0–100 coverage value is a data-coverage heuristic, not statistical confidence.

Double Chance is currently calculated from the 1X2 probabilities, not trained as an independent model. Goals markets use a separate Poisson model.

## Supabase

Existing project: `gzgeklcukrclgwbsmbsp`

The browser app uses only the public/publishable key. Never place a Supabase service-role or secret key in browser code, Vite variables, or committed files. Owner isolation is enforced by RLS.

## Local development

```sh
bun install
bun run dev
bun run test
bunx tsc --noEmit
bun run build
```

The `.github/workflows/ci.yml` workflow runs tests, Edge Function type checks, TypeScript and production build on pushes and pull requests to `main`. A successful CI run must be confirmed in GitHub Actions before release.

## Production deployment

The production target is the existing Cloudflare Worker `moneyball-global`, configured in `vite.config.ts` with Nitro's `cloudflare_module` preset. Keep the existing Worker and the existing Supabase project; do not create another app or move deployment to Vercel. A GitHub commit alone does not prove that Cloudflare has deployed it: verify the Worker deployment and the public URL separately.

## Daily European scan and frozen bookmaker prices

- The daily scan runs once per Europe/Brussels calendar day when the signed-in user opens /mecze and has saved the existing API-Football Pro key in that browser. It is not a background job and cannot run while all app sessions are closed.
- The API key remains in browser-local storage and is sent only to API-Football from that browser; it is not included in the POST payload to Moneyball or stored in D1. Never paste the key into chat or commit it.
- The app imports all eligible geographic-European domestic senior men's leagues (not only the top two), excluding cups, international competitions, women's, youth and reserve teams. Geographic scope follows the existing project M49 list; this is intentionally narrower than the full UEFA membership list.
- /odds pagination is followed and incomplete coverage is reported as partial. API-Football documents 10 results per page, pre-match availability 1–14 days before a fixture, seven-day odds history and updates approximately every three hours: https://www.api-football.com/documentation-v3
- The first confirmed quote from Bwin, Unibet, Ladbrokes, Circus or betFIRST is locked per match/market/selection. Later scans may store new raw provider snapshots, but the prediction's locked price remains unchanged.
- A locked price does not bypass model approval: future scheduled fixture, evidence/history requirements, probability threshold and EV +3% remain mandatory. No missing price or model input is fabricated.
- Runtime verification is required after deployment: one user-initiated scan from the authenticated /mecze page must report matched fixtures and real confirmed Belgian quotes before the production flow is considered proven.
