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

## Verification still required

- Run repository CI and inspect test, TypeScript, build and Worker checks on this branch.
- If CI passes, merge through PR and verify post-merge CI plus Cloudflare deployment.
- The authenticated same-day EUROPA scan from the user's Android session still needs a live check, because its browser-local API-Football key/session is not available to the CI runner.
- Do not claim production activation based only on PR preview or public health status; verify the active production Worker version/SHA.
- No whole-product completion percentage is recalculated by this quote-selection fix.
