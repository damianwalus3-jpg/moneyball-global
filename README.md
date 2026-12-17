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

- Daily fixtures from all eligible geographic-European domestic senior men's league tiers, sourced from API-Football directly in the signed-in browser; fixture inclusion uses API-Football `league.type=League` plus the project's geographic Europe and explicit cup/international/women's/youth/reserve exclusions, not a local-name allowlist
- Prediction engine MONEYBALL GLOBAL 3.8 with explicit data coverage and missing-data reporting
- 1X2 probabilities, Double Chance derived from 1X2, and a separate Poisson goals model
- Automatic MAIN/MEGA/JACKPOT virtual coupon generation using eligible candidates with probability strictly above 65%, EV at least +3%, and fresh confirmed pre-match odds
- Result settlement and coupon settlement
- Fixed €5 virtual analytical stake for every selected pick and generated coupon; the app does not place real-money bets
- The first confirmed, unsuspended pre-match quote from any named bookmaker returned by API-Football is frozen per match/market/selection; subsequent scans reuse the locked price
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

## Daily European scan and immutable bookmaker odds

- The daily scan requests all eligible domestic senior men's league fixtures in the project's geographic Europe scope for the Europe/Brussels calendar day. It is not limited to the first two tiers and excludes cups, international competitions, women's, youth and reserve teams.
- The API-Football Pro key is stored in browser-local storage on the user's device and sent directly from that browser to API-Football. It is never included in the POST payload to Moneyball or stored in D1. Never paste the key into chat or commit it.
- The browser fetches the complete fixture list first, then queries `/odds` without a `bookmaker` filter so API-Football can return all available bookmakers; pages are read up to the provider's 100-page client cap and partial coverage is explicitly reported. The `/odds` endpoint returns 10 results per page, retains seven days of odds history and updates approximately every three hours; actual availability varies by league, season, fixture and bookmaker. Official documentation: https://www.api-football.com/documentation-v3
- Odds are joined to fixtures by stable API-Football fixture ID first. Safe team-name and kickoff matching is only a fallback.
- Any bookmaker returned by API-Football is eligible; there is no Bwin/Unibet/Ladbrokes/Circus/betFIRST allow-list. A usable quote must contain a named bookmaker, mapped market and selection, decimal odds above 1.00, a fresh provider timestamp, pre-match phase and no suspension. The first confirmed quote is frozen for each match/market/selection; later scans do not replace the locked price.
- New predictions are created only for future fixtures in scheduled status. A stored odds lock does not bypass existing model evidence/history, probability or EV +3% approval gates. Every virtual selection/coupon uses a fixed €5 stake; the app does not place real-money bets.
- Automatic daily scan is triggered once per Brussels day when the signed-in user opens /mecze with a key saved. It does not execute in the background while all app sessions are closed.
- A real authenticated production scan with matched fixtures and fresh quotes from any named API-Football bookmaker is still required before claiming that live bookmaker import works end to end.

## Coupon presentation

- Preview and history show every coupon event separately, including match, selection, model probability, accepted leg price and locked bookmaker/source when recorded.
- Coupon totals use the originally stored combined price and gross return first. If those are absent, they are calculated only when every leg has a real odds value. Missing historical prices remain unavailable; the UI must never invent `0.00` odds or returns.
- Fixed virtual stake remains €5; no real-money betting is performed.
