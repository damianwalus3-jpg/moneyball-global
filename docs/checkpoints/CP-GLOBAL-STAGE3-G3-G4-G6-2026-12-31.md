# Checkpoint: MONEYBALL GLOBAL — Stage 3 G3/G4/G6 verification — 2026-12-31

## Scope and status

This checkpoint records the Stage 3 verification after the Stage 1 fixture-source union and Stage 2 live 10/10 match-history gate.

**Stage 3 diagnostic pass: completed. Stage 3 acceptance: BLOCKED.** The current evidence is not sufficient to approve GLOBAL coupon generation. No production gate, probability threshold, EV threshold, bookmaker rule, settlement rule, or write guard was weakened.

## Confirmed preceding stages

- Stage 1: PR #814 merged, commit `8e1d319f297b4913bf8ac1381a00ab8ea5c4f0e7`; API-Football primary fixture source with FootyNomad supplement and conservative deduplication.
- Stage 2: PR #815 merged, commit `4b002b7c4b0d9205653277d4b3954b78649fd652`; live GLOBAL requires at least 10 eligible prior results for each team and 55% model coverage.
- Stage 2 research parity: PR #816 merged, commit `46ce1ba2c7b24ecc7e569327bd872ac3f0156121`; historical public-archive / xG research backtests use the production 10-match floor.
- Production/deployment checkpoint: PR #817 merged, commit `d0b23b1dc46e5d00a63a55b741c4555292e88577`.
- Post-merge Main CI run `52858802921`: SUCCESS.

**Important policy distinction:** the owner G3 calibration benchmark intentionally retains its separate diagnostic minimum of 4 previous matches per team. That is not the live GLOBAL forecast gate, which is 10/10. Do not change one by assuming it must equal the other.

## G3 — actual business gate remains BLOCKED

Latest owner G3 read-only audit currently available:
- Workflow run: `52853851299`
- Generated: `2026-12-30T22:33:22Z`
- Audited head: `ae8893652cff4d5ba5ea739e340c3df195d7b76f`, before Stage 2 PR #815 was merged.
- Workflow execution: SUCCESS; business gate: `BLOCKED_MODEL_OR_SAMPLE`.
- Owner verified history fixtures: 1,803; source rows fetched: 3,248; shared archive history rows loaded: 3,416; no truncation.
- Validation model sample: 304; untouched holdout model sample: 317.
- Market comparison sample: 169; validation: 52; untouched holdout: 117. Both market samples exceed the required minimum of 30 distinct fixtures.
- Complete bookmaker triplets reported by the G3 benchmark: 995.
- Validation targets with quotes: 56; holdout targets with quotes: 135; development targets with quotes: 0.

### Exact reason for the G3 block

The gate requires the model not to be materially worse than both the historical baseline and the market-implied consensus. The model beats the historical baseline, but misses the market-consensus tolerance on Brier and log-loss:

| Split / metric | Model | Market | Model minus market | Allowed difference |
|---|---:|---:|---:|---:|
| Validation Brier | 0.621687 | 0.583911 | +0.037776 | +0.010000 |
| Validation log-loss | 1.039328 | 0.986851 | +0.052477 | +0.020000 |
| Validation top-label ECE | 0.036564 | 0.139142 | -0.102578 | +0.030000 |
| Holdout Brier | 0.625127 | 0.589412 | +0.035716 | +0.010000 |
| Holdout log-loss | 1.038167 | 0.984795 | +0.053372 | +0.020000 |
| Holdout top-label ECE | 0.040486 | 0.052451 | -0.011965 | +0.030000 |

The ECE comparisons pass, but Brier and log-loss fail on both validation and untouched holdout. The report's temperature-calibration shadows (selected temperatures 1.35 and 1.75) did not close the gap and were not applied to live scanning. Development has no historical market-quote coverage, so a market/model blend cannot be honestly tuned on development data from this evidence. Do not tune against validation/holdout or loosen the comparator thresholds.

### Historical odds linkage diagnostic

The same audit's OddsRelay progress showed:
- Target archive: 525 fixtures (162 validation / 363 holdout).
- Sport keys mapped: 209; unmapped: 316.
- Discovery: 445,452 events seen and 504 discovery target links.
- Global fallback jobs: 38/38 completed.
- Fetched pages: 86; events seen: 940; events matched: 185; unmatched: 705; ambiguous: 0.
- Closing events with source ID and sport key: 918; full-identity matches in diagnostics: 226.
- OddsRelay quote rows saved: 5,412; importer progress reported 902 complete bookmaker triplets; 5,400 tokens spent, 44,600 remaining.
- This is enough for the current 52/117 benchmark sample, but it does not fill the development market sample. Do not equate 995 G3 benchmark triplets with the importer's 902 saved-triplet counter; they are separate report counters.
- TipsAudit public audit found 9,663 source rows, 9,594 valid rows and zero exact fixture candidates; it imported no odds.

The next improvement must obtain lawful, timestamped, exact-fixture prematch evidence for the development period (or another independently justified source design) and re-run the full chronological audit. Do not synthesize timestamps, infer fixture links from names alone, or use present-day quotes as historical quotes.

## G4 — PASS (point-in-time operational quote audit)

Latest post-Stage-2 G4 run:
- Workflow run: `52859183391`
- Head: `d0b23b1dc46e5d00a63a55b741c4555292e88577`
- Generated: `2026-12-30T23:08:51Z`
- Business gate: `PASS`.
- 13 distinct GLOBAL fixtures in query; 1 scheduled today in Europe/Brussels; 10 scheduled in the seven-day horizon.
- Fresh valid quote rows: 6,013 across 9 fixtures and 68 named bookmakers.
- Complete 1X2 triplets: 383 across 9 fixtures.
- 72 stale rows were rejected by capture, price and provider-poll freshness checks.
- Maximum quote age policy: 6 hours; timestamp, named-bookmaker, supported-market and prematch/unsuspended checks remain required.

G4 PASS confirms operational quote availability at that audit time. It is not a profitability claim and does not approve any candidate without its exact fresh market/selection price and EV >= +3%.

## G6 — BLOCKED (no real coupon lifecycle to audit)

Latest post-Stage-2 G6 run:
- Workflow run: `52859183232`
- Head: `d0b23b1dc46e5d00a63a55b741c4555292e88577`
- Workflow execution: SUCCESS; business gate: `G6_BLOCKED`.
- Reasons: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.
- Official GLOBAL coupons: 0; active coupons: 0; terminal coupons: 0; verified dual-source coupon results: 0; official settlements in last 24h: 0.

Zero finance mismatches with zero settlements is not a PASS. G6 requires a genuine controlled coupon lifecycle, independent result verification and correct exactly-once stake/return/refund accounting. No synthetic coupon, result, settlement or wallet row may be created to make G6 green.

## Diagnostic workflow note / refresh

The G3 owner audit workflow supports manual dispatch and runs on its scheduled slots (minutes 20 and 50 each hour). It also runs on pushes to `main` when its own workflow file or the listed G3 implementation files change.

PR #818 adds a documentation-only clarification that the G3 diagnostic 4-match minimum is distinct from the live 10/10 forecast gate. Once merged, the workflow's self-path trigger will produce a fresh owner G3 report on the current main revision. PR #818 must still pass its checks; it is not merged in this checkpoint.

A separate G3 Worker log diagnostic run `52857201749` failed with `Cloudflare Observability HTTP 403`. This was a logging-diagnostic permissions failure, not a failed owner G3 audit and not evidence that the coupon generator or live scan failed.

## Decision and next acceptance criteria

1. Keep GLOBAL coupon generation disabled.
2. Obtain timestamped, licensed historical odds evidence in development and maintain exact fixture identity; increase exact mapping coverage without ambiguous or name-only links.
3. Re-run the owner G3 read-only audit on the current main head and preserve chronological development/validation/untouched-holdout isolation.
4. Improve the model only using development data; then require Brier/log-loss/ECE tolerances against both historical baseline and market consensus on validation and untouched holdout.
5. Keep G4's per-candidate six-hour exact-quote and EV >= +3% requirements.
6. Only after G3 and G4 pass, use an explicitly controlled legitimate GLOBAL test-coupon lifecycle to establish G6. Do not bypass the production write guard.

No completion percentage is changed by this checkpoint. There is no claim that Stage 3 acceptance, G3, or G6 has passed.
