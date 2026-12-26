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


## Selected implementation — OddsPapi date-window discovery (2026-12-26)

### Decision
Use the existing configured OddsPapi FREE account as the single historical market source. Do not purchase another odds provider or import a substitute dataset. The official v4 API offers:
- settled soccer fixtures filtered with `sportId=10` and `statusId=2`;
- `/fixtures?from=...&to=...` for a date interval shorter than 10 days, consuming one monthly discovery request per call;
- `/historical-odds` price-change history without monthly request quota, with a maximum of three bookmaker slugs per call and a minimum 3-second interval;
- source price-change timestamps that can be compared strictly to kickoff.

### Code change in branch `fix/global-g3-oddspapi-date-window-discovery-20261226`
- Replaced per-tournament fixture discovery with one soccer `/fixtures` request for each targeted UTC date window.
- Windows span at most 9 UTC calendar days and include the existing 4-hour matching tolerance on both ends; provider intervals remain below 10 days.
- Each provider fixture is linked only after exact country/competition scope, ordered home/away names and kickoff within four hours.
- One discovery window is requested per half-hour scheduler slot. Every request still reserves from the exact free-plan quota, preserving the 10% monthly safety reserve. The 250-request quota is not bypassed.
- Historical prices are imported separately, all account-allowed bookmakers remain eligible in groups of three, with 4.6-second spacing and at most 18 historical requests per step.
- Bumped the persisted plan to version 3 and moved it to owner-scoped dataset key `oddspapi_g3_history_v2:`; old per-tournament plans fail closed rather than being reinterpreted.
- Health and scheduler progress expose both `discovery_windows_*` fields and backward-compatible legacy counters.
- Existing G3 sample requirements, exact fixture matching, pre-kickoff timestamps, quote identity, G4, G6, EUROPA and coupon gates remain unchanged.

### Quota and production status
- The current OddsPapi monthly discovery allowance was already exhausted by the previous plan on 2026-12-26. The scheduled job remains deferred until the documented next reset `2027-01-01T00:00:00Z`; it will resume from the Worker Cron after reset.
- The new implementation has not yet been deployed or run against production in this checkpoint.
- Do not claim G3 PASS until the new importer has actually saved enough real triplets and the read-only G3 audit reports at least 30 validation and 30 untouched holdout samples.
- G4 remains independently PASS from the latest production audit. G6 remains BLOCKED until a real official virtual GLOBAL coupon is created from eligible evidence, settled using dual-source confirmation, and passes finance integrity.
- The GLOBAL coupon generator remains closed. This work optimizes the lawful free historical discovery process; it does not fabricate quotes, skip the provider reset, or unlock the coupon writer prematurely.
