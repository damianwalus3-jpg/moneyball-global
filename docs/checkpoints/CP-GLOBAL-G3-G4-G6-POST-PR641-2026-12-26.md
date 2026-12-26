# GLOBAL gates checkpoint — 2026-12-26 (post PR #641)

## Verified repository state
- Repository: `damianwalus3-jpg/moneyball-global`
- Main commit at checkpoint creation: `8e9a80a610ea46cf781551ea11718ffbcec37843`
- PR #640 fixed G3 archive SQL boolean grouping; the owner archive read now completes rather than failing D1.
- PR #641 merged the Bet-Done manual archive shortcuts in the GLOBAL G3 import panel.
- PR #641 production push CI: SUCCESS.
- PR #641 Cloudflare Worker deploy: SUCCESS.
- Post-deploy G4 and G6 audit workflows both executed successfully as audit jobs. Their business gates remain blocked as detailed below.

## G3 — DATA BLOCKED (not an execution failure)
Latest verified G3 report after PR #640:
- Owner archive D1 read: COMPLETE.
- Exact ordered team/fixture joins with market evidence: 2 total (0 validation, 2 untouched holdout).
- Minimum evidence requirement remains 30 validation + 30 untouched holdout complete bookmaker 1X2 triplets.
- Therefore G3 remains BLOCKED. No weakening of exact fixture matching, chronological split, timestamps, or market triplet requirements.
- PR #641 adds click-to-configure manual CSV shortcuts for 11 Bet-Done competitions: Ethiopia Premier League; Morocco Botola Pro and Botola 2; Iran Persian Gulf Pro League and Azadegan League; Bahrain Premier League; Ghana Premier League; Jamaica Premier League; Mauritania Super D1; Thailand League 1 and 2.
- These archive pages currently cover seasons through 2025. User must manually choose season and export CSV. The app does not scrape/download automatically. Only exact country, competition, date, home/away ordered matches are eligible.
- Footiqo Egypt and Bet-Done Iran Azadegan import paths already exist; do not mistake Iran Azadegan for the Persian Gulf Pro League.

## G4 — OPERATIONALLY BLOCKED
Latest post-PR #641 G4 audit:
- Scheduled GLOBAL fixtures today: 11.
- Fresh GLOBAL fixtures: 0.
- Fixtures with complete 1/X/2 triplets: 0.
- Gate: `BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES`.
- Health endpoint confirms API-Football key is configured but transport is `direct`. Latest automatic results sync reported an API-Football rate limit and set direct-egress cooldown until `2026-12-26T21:30:46.728Z`.
- OddsPapi key is configured, but its GLOBAL historical scheduler is deferred until quota reset `2027-01-01T00:00:00Z`; no tournaments or historical fixtures queried and no quotes saved.
- Do not bypass cooldown, edit timestamps, accept stale quotes, or spend requests in a retry loop.
- Fresh browser scan uses the user's locally stored API-Football key. The key must never be pasted into chat or committed to the repository. User action is needed to open GLOBAL scan and let pagination finish after cooldown. Europe scan is separate and must remain unchanged.

## G6 — BLOCKED (no production coupons/results yet)
Latest post-PR #641 G6 audit:
- Official GLOBAL coupons: 0.
- Dual-source verified GLOBAL coupon results: 0.
- Official GLOBAL settlements in last 24h: 0.
- All structural/wallet mismatch counters are zero only because no GLOBAL coupon/settlement exists.
- Gate reasons: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.
- Do not create fake production coupons or settlements. After G3/G4 pass, use an isolated staging/E2E or explicitly controlled virtual canary path to prove one debit, independent dual-source result, exactly one return/refund, and wallet reconciliation.

## Scope / safety invariants
- Egypt is explicitly excluded from the non-European GLOBAL scope in `isExcludedFromNonEuropeanGlobalScope`; EUROPA has its own independent geographic/UEFA gate.
- GLOBAL and EUROPA coupon namespaces and statistics must remain separate.
- Keep production cutover false and GLOBAL coupon generation disabled until G3, G4 and G6 are genuinely green.
- Keep odds immutable after first accepted confirmation; retain original provider timestamps and the six-hour freshness policy.
- Maintain probability threshold >65%, EV minimum +3%, and virtual stake €5.
- Do not claim gate completion based only on a successful audit workflow; inspect the business gate field.

## Next required operations
1. User opens the deployed app on Android, selects GLOBAL (not EUROPA), confirms the API-Football key is already stored locally, and runs a full scan after the cooldown. Do not send the key in chat.
2. User downloads real CSV exports from the listed Bet-Done pages for available 2024–2025 seasons and imports them through the G3 manual archive panel.
3. Re-run read-only G3/G4 audits after fresh data lands. Confirm at least 30 validation and 30 untouched holdout triplets, plus fresh production GLOBAL 1X2 coverage.
4. Only after G3/G4 pass, implement/verify the isolated G6 virtual coupon lifecycle and reconcile wallet balances.
5. Keep EUROPA untouched and keep Egypt excluded throughout.

## Confirmed run references
- PR #640 merge commit: `12f01a47daa0beb9f6609094689eccd6aa30b190`
- PR #641 merge commit: `8e9a80a610ea46cf781551ea11718ffbcec37843`
- PR #641 CI: `51964096178` SUCCESS
- PR #641 deploy: `51964096168` SUCCESS
- Latest G4 audit: `51964303150` SUCCESS as an audit job; business gate BLOCKED
- Latest G6 audit: `51964303026` SUCCESS as an audit job; business gate BLOCKED
