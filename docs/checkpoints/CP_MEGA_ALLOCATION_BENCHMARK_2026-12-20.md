# CP — MEGA allocation benchmark and production decision (2026-12-20)

Date: 2026-12-20 (Europe/Brussels)

## Source of truth

- Repository: `damianwalus3-jpg/moneyball-global`
- Production base: `328218378eec7b373b4c20039e9abc1ecaf01012`
- PR: #358 (research/benchmark changes only; do not activate an alternative MEGA allocator).
- Branch: `bench/mega-balanced-allocation-v2-20261220`
- Latest PR-head CI #2796 (run `50659810278`): SUCCESS, 30 successful steps, no failed steps.
- Read-only production archive benchmark #86 (run `50659805990`): SUCCESS, completed the full chronological comparison. Earlier run #73 was also used to verify package-only chronological split and fixed partition results.
- Archive inputs are public historical fixture/results rows. No user coupon ledger, owner predictions, private odds or finance data were changed.

## Objective

Test whether the current two-MEGA builder can improve the chance of winning a full three-leg coupon by changing only how the same six highest-ranked eligible fixtures are distributed between the two MEGA coupons.

Current baseline: reserve the top three predictions for MAIN, then assign MEGA ranks 4–6 to the first coupon and ranks 7–9 to the second. A day is eligible only when at least nine unique selections exist (three MAIN plus six MEGA legs).

The benchmark evaluates package-only dates, not all days that happened to have one or more eligible picks. It splits the 134 dates with at least nine picks chronologically: 80 development days, 27 validation days, 27 untouched holdout days. Every package is paired with the baseline on the same six fixtures and same date. There are 160 development, 54 validation and 54 holdout MEGA coupons per comparison. The newest rank-partition selection criterion chooses a pattern on development by the daily rate of days with at least one winning MEGA, mean wins per day as tie-break, then evaluates the frozen pattern on validation and untouched holdout.

## Candidate 1 — balance model probability products

The candidate keeps the same six highest-ranked fixtures and searches every unique 3+3 split to make the two MEGA combined model probabilities as close as possible.

| Period | Baseline | Balanced candidate | Change | Brier baseline → candidate |
|---|---:|---:|---:|---:|
| Development | 73/160 = 45.6% | 77/160 = 48.1% | +2.5 pp | 0.2539 → 0.2505 |
| Validation | 36/54 = 66.7% | 34/54 = 63.0% | -3.7 pp | 0.2473 → 0.2499 |
| Untouched holdout | 37/54 = 68.5% | 40/54 = 74.1% | +5.6 pp | 0.2353 → 0.2226 |

**Promotion gate: NOT PASSED.** Development and holdout improved, but validation hit rate fell by 3.7 percentage points. The dynamic balanced split must not replace the live allocator.

## Candidate 2 — nine fixed rank partitions

The benchmark enumerated all nine alternate partitions of MEGA ranks 1–6, excluding the existing 1–3 / 4–6 split. It selected a pattern only on development by the percentage of days where at least one of the two MEGA won; mean wins per day was the tie-break. The selected pattern was then frozen for validation and holdout.

Selected first-MEGA ranks: **1, 2, 4** (one-based); second MEGA receives ranks **3, 5, 6**.

| Period | Baseline | Selected partition | Change | Brier baseline → candidate |
|---|---:|---:|---:|---:|
| Development | 73/160 = 45.6% | 82/160 = 51.3% | +5.7 pp | 0.2539 → 0.2474 |
| Validation | 36/54 = 66.7% | 36/54 = 66.7% | 0.0 pp | 0.2473 → 0.2456 |
| Untouched holdout | 37/54 = 68.5% | 38/54 = 70.4% | +1.9 pp | 0.2353 → 0.2350 |

**Promotion gate: NOT PASSED.** The development-selected pattern tied the baseline on validation hit rate. The holdout increase is only one additional winning coupon among 54; this is not enough to claim a repeatable improvement.

### Daily MEGA portfolio result (latest benchmark #86)

The pair-level target is whether at least one of the two MEGA coupons wins on a day. This is measured directly from the two disjoint three-leg coupons; it does not assume coupon independence.

| Period | Baseline days with ≥1 MEGA win | Selected ranks 1,2,4 | Change | Mean wins/day baseline → candidate |
|---|---:|---:|---:|---:|
| Development | 50/80 = 62.5% | 59/80 = 73.8% | +11.3 pp | 0.913 → 1.025 |
| Validation | 25/27 = 92.6% | 25/27 = 92.6% | 0.0 pp | 1.333 → 1.333 |
| Untouched holdout | 23/27 = 85.2% | 24/27 = 88.9% | +3.7 pp | 1.370 → 1.407 |

**Pair-level promotion gate: NOT PASSED.** Although the selected split improves development and holdout, validation is exactly tied: 25 of 27 days for both. The fixed rank split therefore does not demonstrate a reliable prospective improvement. Individual MEGA outcomes are also not better on validation: 36/54 for both baseline and candidate.

## Production decision

**No alternative MEGA allocation is promoted.** The live `buildCouponBatch(..., 2)` remains on the existing contiguous 3+3 probability ranking. The experimental balanced allocation is used only by the archive benchmark candidate. The fixed-rank sweep is also benchmark-only.

The PR must not introduce a production selection change. Its useful retained work is the repeatable archive comparison, package-eligible 60/20/20 split, tests, and report of all nine rank partitions.

All live gates remain unchanged:
- strictly P > 65%;
- EV >= +3%;
- fresh, confirmed pre-match odds;
- unique fixtures and exact 3-leg MEGA structure;
- €5 virtual stake;
- no changes to stored coupons, results settlement, bankroll or finance ledger.

The archive contains no historical bookmaker prices, so none of these results proves EV, price freshness or ROI. A new live algorithm must also pass a forward test with real locked quotes and settled outcomes before promotion.

## Next evidence required

Do not re-tune against this same holdout. Collect more forward settled coupons with immutable bookmaker quote snapshots and compare the baseline against a predeclared candidate on future dates. Require a larger holdout and positive hit-rate change without material Brier deterioration before changing the production allocator.
