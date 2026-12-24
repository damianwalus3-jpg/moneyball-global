# MONEYBALL GLOBAL — archive-wide, team-first G3 odds reconciliation

Date: 2026-12-24 (Europe/Brussels)

## Scope / active runtime

- This work changes the active Cloudflare Workers + four-D1 application path only: main, predictions A, predictions B and ODDS.
- No Supabase migration, API or data path is used by this repair. Supabase source files in the repository are legacy for this runtime.
- No historical import is restarted and no existing odds, model results, predictions, coupons, settlements, bankroll or EUROPA rows are changed.

## Evidence before this repair

The authenticated Android G3 report at 2026-12-24 14:56–14:57 showed owner history 722, validation 72, untouched holdout 97, but market validation/holdout 0/30, owner quote rows 0, linked rows 0 and ODDS available.

The main-branch read-only audit at 2026-12-24 15:31 read 722 market targets and 2,490 ODDS match candidates. It reported no owner targets linked, zero complete 1X2 triplets and owner archive presence true. Critically, that audit selected archive candidates only from a ±4-hour kickoff window, then compared teams. Its mismatch samples were therefore mostly unrelated fixtures that happened to be near the same time (e.g. a Libyan club target compared with a CAF fixture; Jamaican club targets compared with Nations League teams). That was not enough evidence to conclude that the teams did not exist in ODDS at other dates.

## New matching method on branch

1. Load all ODDS-side match rows for the authenticated owner that have at least one complete named-provider/bookmaker prematch 1X2 triplet, with odds in the existing valid range, no suspension, timestamps before kickoff and within 14 days, and a maximum one-hour triplet timestamp spread.
2. Candidate quote rows remain read-only and use the existing `provider_odds_owner_match_capture_idx`. The ODDS match universe uses `matches_owner_kickoff_idx`. Read is bounded at 20,001 archive rows; hitting the sentinel fails closed and does not resolve partial data.
3. Compare the ordered home and away team identities against the entire ODDS archive first, using the repository's existing conservative cross-provider `teamNamesMatch` policy. A partial team match or shared token is diagnostic only and never enough to link odds.
4. Only after both ordered teams match, require exact normalized country, exact normalized competition, and kickoff within ±4 hours.
5. Link a history target only if exactly one unique ODDS `matches.id` survives; an ambiguous target is not linked. The same ODDS match cannot be reused for two different history targets.
6. Read the stored prematch 1/X/2 quotes from the linked ODDS `match_id`, projecting them onto the authenticated G3 history target. The original 14-day age check, same provider/bookmaker triplet and 1-hour spread validation remain in force.
7. Diagnostics now separate: full ODDS archive match rows read, ordered team-pair candidates, country/competition mismatch, kickoff mismatch, ambiguous matches, linked targets, candidate truncation, and final quote/triplet counts.

## Regression coverage

- Full archive query is owner-scoped, uses the matches kickoff index and provider quote match index, checks valid complete triplets and reads one sentinel row beyond the cap.
- A team pair found in the archive links only after country/competition/kickoff validation.
- A date-only or partial-team coincidence is not linked.
- Multiple exact matches and reuse of one ODDS match across targets fail closed.
- A truncated archive read returns no links.

## External source research for coverage gaps

- TheStatsAPI offers a 7-day free trial with all endpoints, no card required. Its historical odds endpoint is `/football/matches/{match_id}/odds`, returning opening and last-seen 1X2 prices for supported matches. Coverage varies by match, competition, bookmaker and market. Paid Starter pricing currently displays $50/month, 100,000 requests/month and 120 requests/minute. Official pages: https://www.thestatsapi.com/odds-api/historical-football-odds and https://www.thestatsapi.com/football-api.
- TheStatsAPI says 150 competitions are available by default, up to 1,196 on request, and five bookmaker sources are covered (Bet365, Pinnacle, Paddy Power, Betfair Sportsbook, Kambi). Odds availability must be checked match by match. Official coverage: https://www.thestatsapi.com/coverage.
- FootballCharts advertises free current/previous-season results, but historic odds are a separate paid archive: 2020/21–2025/26, opening/closing markets, €29 one league or €199 all 98 leagues. Commercial API is also separate. Terms for embedding a bulk archive in this application must be checked before purchase/import. https://www.football-charts.com/csv-downloads.
- The free Football-Data.co.uk CSV use policy explicitly limits use to personal betting or academic research and excludes commercial or AI model-training projects; this source is not to be scraped/imported for Moneyball. https://football-data.co.uk/contact.php.
- The Odds API offers paid historical snapshots from 2020-06-06 (10-minute, later 5-minute intervals). It is request-credit based and is not assumed to be free. https://the-odds-api.com/historical-odds-data/.

## What has not been claimed

- The external providers have not yet been queried for this owner's 722 targets: no TheStatsAPI/Odds API key is configured in the app and no licensed bulk archive has been purchased.
- No public web table, current price, inferred team name, result, or synthetic price is used as historical odds.
- G3 remains blocked until the team-first full-archive run has produced actual owner 1/X/2 quote rows and enough qualifying validation and untouched-holdout market observations.
- If the full archive finds no exact team pairs or no 1X2 coverage, external licensed coverage is required. TheStatsAPI's free 7-day trial is the most practical next test; a user must create the trial account and add its key to a Cloudflare Worker secret, not paste the key into chat.

## Current branch

`fix/global-g3-archive-wide-team-first-20261224` — awaiting exact-head Moneyball CI, Cloudflare preview/deploy and a fresh production read-only G3 audit. Do not merge if CI fails; do not enable GLOBAL coupon writes unless independent G3, G4 and G6 gates pass.