# Checkpoint — EUROPA newest bookmaker quote, neutral selection — 2027-01-01

## Scope

Branch: `fix/europa-latest-bookmaker-quote-20270101`

This change removes Bwin-first selection from every EUROPA quote-decision path found in the repository. The chosen bookmaker is whichever supported named bookmaker supplied the latest valid quote for the exact fixture, market and selection.

## Selection rule

For EUROPA, valid quotes are ordered by:

1. `provider_polled_at DESC`
2. `captured_at DESC`
3. `price_timestamp DESC`
4. stable quote ID ascending, then provider/bookmaker name only as neutral deterministic tie-breaks.

No bookmaker, country or brand receives a priority tier. The quote is chosen before EV/minimum-odds checks. The application does not replace a newest quote that fails a gate with an older quote that passes it; it keeps the newest evidence and rejects the candidate transparently.

Fresh cache quotes still have to pass the shared current-quote validation (named bookmaker, mapped market and selection, valid timestamps, pre-match, unsuspended and within the current freshness window). Immutable historical observations still have to be confirmed pre-match, have valid non-future timestamps and predate kickoff; the historical archive has no arbitrary six-hour cutoff.

## Paths covered

- Main D1 EUROPA scan: latest immutable prematch observations; the optional current-cache fallback is now also sorted neutrally for EUROPA. GLOBAL cache fallback retains its old comparator.
- D1 EUROPA coupon-evidence refresh: latest fresh quote selected for both retry options and first-quote evidence; options are ordered from the selected latest quote.
- Coupon assessment and generation: EUROPA historical decision and retry options use the timestamp-first helper. The coupon writer continues to recheck exact immutable evidence, source IDs, timestamps, prematch phase, suspension, calibrated probability, odds floor and EV.
- EUROPA chronological coupon backtest: explicitly enables the same historical selection mode.
- Legacy scheduled `moneyball-predict` Edge Function: European fixture prediction cache now selects latest quote by timestamp and includes quote ID for deterministic ties.
- Scan diagnostics and UI summary: replaced Bwin/Belgian/fallback tier messaging with neutral `selected_odds_by_bookmaker` counts and `LATEST_CONFIRMED_PREMATCH_ACROSS_BOOKMAKERS` policy metadata.

The first quote audit lock remains immutable for traceability. The separate EUROPA decision quote is the latest quote used for the current decision/coupon checks.

## Regression coverage added

- Latest Unibet quote beats an older Bwin quote even when the older Bwin odds would have passed EV and the newest quote does not.
- Exact timestamp ties use a stable neutral ID, not bookmaker preference.
- Incremental EUROPA retry options also select the latest provider observation and reject rather than fall back to older Bwin.
- Existing legacy comparator tests remain, because non-EUROPA/fresh-only paths may still rely on their separate policy.

## Scope protection

GLOBAL G3/G4 and its separate locked-snapshot policy are not intentionally changed. MAIN 1.40, normal EV +3%, TADZIA/JACKPOT +5%, probability thresholds and PAPER/virtual coupon accounting are unchanged.

## Verified delivery

- PR #905: https://github.com/damianwalus3-jpg/moneyball-global/pull/905 — merged to `main`.
- Merge commit: `ca05cb0af37819f1a73b307e5c44acba5b1748e2`.
- PR CI run `53206088449`: SUCCESS; 1,864 tests passed, TypeScript, build, Cron handler validation and Wrangler Worker dry-run all passed.
- Post-merge Moneyball CI run `53206409075`: SUCCESS.
- Production Cloudflare deploy run `53206409002`: SUCCESS. Deployment log confirms Worker `moneyball-global` deployed at `https://moneyball-global.damianwalus3.workers.dev`, production version `d8193265-b314-450b-89be-623d713b4a79`.
- Production D1 migrations were correctly skipped because this code-only change adds no migrations.
- GLOBAL production prematch G4 audit run `53206409071`: SUCCESS.
- Vercel preview is rate-limited by its free daily deployment cap (>100 deployments); this did not block the Moneyball CI or Cloudflare production deployment.
- The authenticated same-day EUROPA scan from the user's Android session remains the final user-context acceptance check, because the browser-local API-Football key/session is not available to CI. Confirm the selected bookmaker and timestamp in the live scan before treating the full user-facing acceptance as complete.
- No whole-product completion percentage is recalculated by this quote-selection fix.
