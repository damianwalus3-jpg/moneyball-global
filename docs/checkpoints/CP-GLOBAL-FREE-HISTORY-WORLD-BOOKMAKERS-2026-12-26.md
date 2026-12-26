# CP-GLOBAL-FREE-HISTORY-WORLD-BOOKMAKERS — 2026-12-26

## Purpose
Find and implement a genuinely free, lawful way to expand G3 market evidence for non-European GLOBAL fixtures without changing EUROPA or weakening quote-validation rules.

## Verified baseline before this change
- Production G3 audit after the Egypt exclusion: 1,757 eligible owner-history targets; 2 targets with attached market quotes; 60 quote rows; 20 complete bookmaker triplets; market comparison validation sample 0 and untouched holdout sample 2.
- G3 minimum remains 30 validation and 30 untouched holdout bookmaker triplets, exact ordered fixture match, full-time 1X2, and pre-kickoff quote timestamps.
- Current user OddsPapi key is configured in the Cloudflare Worker. The production scheduler had recorded `ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET` with `resume_at=2027-01-01T00:00:00Z`. No provider request was made by the read-only G3 audit.
- The API-Football key remains useful for current fixtures and recent odds, but its historical-odds window does not fill the older G3 sample.

## Public source findings
1. **OddsPapi free historical endpoint** — the strongest automated fit for the 2026 G3 target cohort. Discovery endpoints consume a monthly free request budget; the account currently reports quota exhaustion until 2027-01-01. Historical price retrieval is a separate endpoint, supports at most three bookmaker slugs per call, and requires a delay between calls. The source returns price-change timestamps, so the app can retain the original pre-kickoff times rather than fabricate capture times.
2. **TipsAudit public CSV / GitHub** — CC-BY-4.0, no key and no file rate limit, with 9,663 pre-kickoff prediction records from 2026-06-11 to 2026-11-30 in the 1 Dec 2026 snapshot. It includes Pinnacle prices and closing data, but it is a one-row-per-prediction track record, not a complete global bookmaker odds archive. Every match must still be matched exactly; it cannot be assumed to provide 30/30 samples for the present GLOBAL leagues.
3. **Bet-Done** — free CSV/XLSX archives for 1,039 tournaments with opening/closing 1X2 lines. Its public pages include non-European competitions such as Iran Azadegan and Bahrain Premier League, with 2024 and 2025 files. Its current terms allow knowledge-base downloads for personal, non-commercial use only and expressly prohibit resale and bulk automated downloading. It may be used for a user-directed manual export and exact-match import, not an unattended crawler. The inspected league files end in 2025, so they cannot alone satisfy the current 2026 validation/holdout.
4. **Football-Data.co.uk** — free CSVs, but the stated fair-use terms restrict use to private personal/academic research and say the dataset is not intended for commercial or AI data-training products or automated scraping. Not added as an automated ingestion source.
5. **OddsHistory.io** — free Pinnacle opening/closing CSVs are visible for nine European leagues. That is not suitable for the non-European GLOBAL G3 universe and EUROPA is intentionally untouched.
6. **Hugging Face World Football Timestamped Odds** — broad 90-competition sample with 2016-2026 timestamps, but the public repository exposes only a 20-match free sample; the full data is paid. It is not treated as a free complete archive.

## Implementation in this branch
- Replaced Belgium-first bookmaker selection with a stable worldwide ranking: Pinnacle, Bet365, 1xBet, Betfair, Betano, Marathonbet, Dafabet, SBO, Unibet global variants, then remaining books; Belgian-only providers are last-resort fallbacks.
- Retains every valid bookmaker enabled by the exact free OddsPapi account allowlist; it does not truncate to the first three.
- Splits retained bookmakers into groups of three per `/historical-odds` request.
- Sizes each scheduled import step according to bookmaker count so it makes no more than 18 historical requests per Cron execution.
- Stores the historical request counter in the resumable plan and exposes it through authenticated progress and the read-only health summary.
- Saves the bookmaker-batch cursor after each successful bookmaker group. If a scheduled execution ends or returns a 429/quota response, the next run resumes at the next group. Quote writes remain idempotent through stable quote IDs.
- Decodes OddsPapi's nested error payload so `REQUEST_LIMIT_EXCEEDED` is reliably identified and the scheduler defers until the next UTC monthly quota reset.
- Bumped the persisted plan schema to version 2 because it now carries a per-fixture bookmaker cursor and partial-triplet state. Version-1 plans fail closed and are re-initialized instead of being misread.
- EUROPA filters, quote age limits, exact fixture matching, 30/30 G3 minimums, G4 quote freshness, G6 settlement requirements, wallet logic and the production coupon gate are unchanged.

## Guardrails
- No API key, account id, or user secret is written into source control.
- No free provider quota or access control is bypassed.
- No provider timestamps are rewritten to kickoff or import time.
- No historical odds are inferred from match results, standings or current prices.
- No fake validation/holdout rows, test coupons or production settlements are created.
- The GLOBAL coupon gate stays closed until G3, G4 and G6 independently pass.

## Next verifiable production sequence
1. On 2027-01-01 UTC, the scheduled worker should resume the saved/deferred G3 plan or initialize it, query only competitions relevant to the 2026+ validation/holdout targets, and consume the free discovery budget conservatively.
2. Once fixtures are matched, import every account-enabled bookmaker in batches of three, preserving per-outcome price timestamps and checkpointing each batch.
3. Rerun the read-only G3 audit. G3 passes only after it reports at least 30 validation and 30 untouched holdout complete bookmaker triplets with exact match and timestamp checks.
4. Re-run G4 against newly scanned real fixtures and quotes.
5. Complete a controlled, isolated GLOBAL coupon lifecycle with a real virtual coupon, two independently verified results and exactly one wallet debit/return; then rerun G6. Do not fabricate production rows to bypass the gate.

## Current branch
`fix/global-free-oddspapi-worldwide-books-20261226`

This checkpoint documents an implementation and a data-source investigation. It is not evidence that G3 or G6 has passed; only post-deploy production audits can establish that.
