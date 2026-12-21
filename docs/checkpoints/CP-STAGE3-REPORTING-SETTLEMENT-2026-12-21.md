# Checkpoint: Stage 3 — reporting and coupon settlements

Date: 2026-12-21 (Europe/Brussels)

## Scope and baseline

- Repository: `damianwalus3-jpg/moneyball-global`
- Working branch: `fix/match-analysis-integrity-audit-20261221`
- PR: #395 — **Harden full match analysis integrity and quote reuse**
- Current verified branch head: `5c5f567cf362184ae673cccfca0daff391ed3a51`
- PR #395 remains **open / Draft**. This checkpoint does not authorize or claim a merge or production deployment.
- Reference policy: `docs/checkpoints/CP-COUPON-TYPE-FINANCIAL-STATS-2026-12-20.md` and `docs/D1_SETTLEMENT_RETRY_SAFETY_CHECKPOINT_2026-12-17.md`.

## Completed in code

### 1. Coupon ledger is the financial source of truth

- Coupon history and finance summaries read signed, owner-scoped aggregates from `bankroll_transactions` for both `stake` and `return`.
- Reports retain transaction counts and signed amounts; negative amounts are not converted to positive values with `ABS(amount)`.
- The same financial validator is used by coupon analytics and the headline statistics calculation.
- `potential_return` remains forecast-only. It is never substituted for an actual payout or refund.
- A positive-stake coupon requires exactly one stake transaction whose amount matches the coupon stake (within EUR 0.01). A zero-stake record requires zero stake transactions and zero recorded stake.
- A won positive-stake coupon requires exactly one positive return greater than its stake. A lost coupon requires no return. A void/cancelled positive-stake coupon requires exactly one return equal to the stake (within EUR 0.01). A zero-stake void/cancelled coupon may have no stake or return transaction.
- Missing, negative, duplicated or mismatched ledger entries make the financial result incomplete: payout, net profit and ROI are withheld rather than estimated.
- PAPER coupons remain excluded from official totals.

### 2. History cards use immutable decision evidence

- Coupon-leg market, selection and probability are read from the persisted `coupon_legs` decision snapshot, not from a later mutable prediction row.
- Per-leg odds use the coupon-leg saved odds or the immutable quote snapshot written with that coupon; current prediction odds are not used as a fallback.
- Settled coupon cards display real ledger payout/refund and ledger net profit. Open coupons display a clearly labelled potential return.
- Missing ledger evidence produces a visible incomplete-finance warning.
- JACKPOT cards require at least three stored legs. A partial two-leg record remains unavailable even if a combined AKO or potential return was stored.

### 3. Statistics and dates

- Coupon analytics deduplicate coupon IDs before computing totals.
- Win rate remains wins / (wins + losses); pending, void and cancelled statuses do not enter hit rate.
- Monthly win/loss trend uses `settled_at` and the Europe/Brussels calendar. A missing settlement timestamp is not replaced with the coupon creation date.
- Status normalization consistently supports both `cancelled` and legacy `canceled` values in reports and coupon-list filters.
- The Statistics headline is explicitly scoped to the full official ledger. The per-type MAIN, MEGA, JACKPOT, TADZIA and TEST cards use the documented clean history from 17 December 2026.
- Historical `EXTRA` is excluded by the existing clean-history policy; it is not silently folded into MEGA.
- Manual refresh and coupon mutations invalidate/refetch the separate coupon-history and finance-summary queries so figures do not remain stale in cache.

### 4. Retry and duplicate protection reviewed

- D1 migration `0007_transactional_coupon_writes.sql` defines partial unique indexes for one stake and one return per coupon, and one match per coupon.
- Coupon batch creation writes coupons, legs, stake rows and the owner/request receipt in one D1 batch. Replays return the original receipt IDs; the unique receipt key prevents a repeated request from creating a second batch.
- Settlement uses idempotent stake insertion and a return upsert protected by the unique return index. Cancellation replay uses the same repair statements and recalculates the owner's running balances.
- Result synchronization reconciles coupon state and related ledger writes in a D1 batch; failed reconciliation remains retryable on a later pass.
- No production coupon, prediction, result, history or bankroll row was modified during this code work. No new D1 migration was introduced by Stage 3.

## Automated verification

Latest verified head: `5c5f567cf362184ae673cccfca0daff391ed3a51`

GitHub Actions PR CI run: [50874161410](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50874161410) — **SUCCESS**.

- Test files: **83 passed**
- Tests: **845 passed**
- Supabase Edge Runtime type dependency and Edge Function type-check: PASS
- D1 migration utilities and bounded/idempotent import validation: PASS
- TypeScript `bunx tsc --noEmit`: PASS
- Production build: PASS
- Cloudflare Cron Trigger and scheduled handler validation: PASS
- Wrangler Worker bindings dry-run: PASS
- API-Football egress relay syntax and OCI installer shell syntax: PASS

## Remaining gates — do not mark Stage 3 / project 100% before these pass

1. Keep PR #395 open until the complete PR diff is reviewed as one change set. It is still Draft; do not merge on the basis of unit CI alone.
2. After an approved merge, verify the exact merge SHA's Cloudflare deployment and D1 schema/health checks. This checkpoint does not claim that the current branch has been deployed.
3. In an authenticated Android session, perform an end-to-end trace for a real due fixture that has independently verified final status:
   - verify the persisted `match_results` row and its two-source confirmation;
   - verify prediction and coupon-leg outcomes;
   - verify the coupon status and exactly one correct stake/return transaction (or loss/refund);
   - verify `balance_after` and the resulting bankroll balance;
   - verify the same payout, net profit, ROI and history entry in the app.
4. Inspect the deployed `automatic_results_sync` summary after a scheduled run. A run with `due_matches=0` proves only that the scheduler executed; it does not prove a real coupon settlement.
5. Recheck the live Statistics, Coupons, Tracker and Bankroll pages after deployment. No authenticated Android/UI smoke test or real production coupon settlement is claimed by this checkpoint.

## Handoff

Continue from this checkpoint and PR #395. Stage 3's code and automated CI are green at the head SHA above, but production deployment and authenticated end-to-end verification remain open gates. Preserve the existing historical data and do not fabricate or backfill missing historical payouts.
