# MONEYBALL GLOBAL — owner G3 sample and market-history repair

Date: 2026-12-24 (Europe/Brussels)
Branch: `fix/global-g3-history-sample-cap-20261224`

## Evidence from the user's latest authenticated Android scan
- Scan completed 2026-12-24 00:58 Brussels, GLOBAL scope.
- 21 worldwide fixtures; 21 pre-match; 224 model markets; 224 existing forecasts updated.
- 16/21 fixtures had enough history; 5 did not.
- 885 fresh bookmaker quote rows from 10 accepted bookmakers.
- 136/224 model markets had a fresh quote for the exact market/selection; 88 did not.
- Raw model EV at or above +3%: 47; raw EV below +3%: 89. These are uncalibrated scan diagnostics, not approved picks.
- API-Football history calls 42/42; 523 results saved; no pending teams; shared archive added 148 rows and used 84. Archive rows remain research/model history only.
- Beta forecasts created: 0, updated: 224. Coupon generator remained closed pending G3/G4/G6.

## Root cause addressed
- The authenticated owner G3 diagnostic previously hard-capped source extraction at 240 owner fixtures. Its route sets `source_rows_truncated=true` whenever the cap is reached, and the G3 report deliberately fails closed on truncated data. A 523-result history import can therefore be marked truncated even though the required history exists.
- Increase the bounded extraction ceiling to 1,000 owner rows. This is still a hard cap; reaching it continues to block the report until the sample is expanded safely.
- G3 now also includes previously scanned GLOBAL API-Football/FootyNomad fixtures whose result row is verified and whose source label contains two distinct providers (`+`). It continues to include imported `API-Football-Global-History` records. Owner ID, explicit result verification and GLOBAL competition/team scope remain mandatory.
- This allows G3 to evaluate actual owner fixtures whose exact pre-match odds were captured in the ODDS D1 database before kickoff. Public archive rows remain only strictly past-only model history, never owner targets or settlement records.

## G3 requirements unchanged
- At least 60 owner-verified fixture targets.
- At least 30 evaluated forecasts in chronological validation and 30 in untouched holdout.
- Same country and exact competition, strictly past-only history, minimum 4 verified matches per team, maximum 17, 2024+ cutoff.
- Market comparison requires at least 30 owner-captured, fresh, same-provider/bookmaker 1X2 triplets in each validation and holdout block.
- Existing Brier, log-loss and ECE guardrails remain unchanged. No tuning on the untouched holdout.

## Odds-history research
- API-Football official docs: prematch odds are typically available 1–14 days before kickoff, update about every 3 hours and only retain 7 days of history. Long-range historical prices must be captured prospectively and persisted by Moneyball; they cannot be fetched retroactively from API-Football.
- The Odds API documents historical football/sports snapshots back to 2020, but its historical endpoint is paid and requires a separate key. It is not automatically included in the user's API-Football Pro subscription; do not make paid calls or activate it without a configured key and account approval.
- Sportmonks Premium Odds has pre-match odds history only up to 7 days after kickoff and is an optional paid add-on; it is not a substitute for a 2024+ archive.
- Football-Data.co.uk provides historical CSV odds for selected European leagues and restricts use to private individuals, not commercial or automated AI-training use. It does not solve the non-European GLOBAL requirement and must not be used as if it were a complete worldwide source.

## Safety / remaining gates
- `GLOBAL_COUPON_GENERATION_ENABLED=false` remains unchanged.
- G4 was passed on the 2026-12-24 production one-day audit: 13 same-day fixtures with fresh odds, 885 quote rows, 10 bookmakers, 80 complete 1X2 triplets. The user's later 00:58 scan must be re-audited to measure its exact 21-fixture quote set.
- G3 still needs the actual authenticated endpoint report after this code is deployed. The history count in a scan is not itself a G3 pass; the validation/holdout metrics and historical market sample must pass.
- G6 still needs proof of two-source result confirmation, a GLOBAL coupon leg reconciliation and exactly-once wallet update without touching EUROPA.
- Never loosen EV, probability, freshness, exact-market, source verification, duplicate, stake or finance rules. Never fabricate odds or results.
- No private owner identifiers, raw team history, API keys or secrets are placed in logs or artifacts.