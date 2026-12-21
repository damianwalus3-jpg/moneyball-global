# Stage 3 — official coupon settlement and bankroll ledger integration tests

Date: 2026-12-21 (Europe/Brussels)

## Production baseline

- PR #401 fixed the Cloudflare D1 cooldown query's five-term compound SELECT limit. Its first post-deploy result sync at 21:30 UTC confirmed that the D1 cooldown state could be read successfully: 2 API-Football requests, 2 further requests skipped, actual provider RATE_LIMIT recorded, and no D1 SQL/cooldown-state error.
- PR #402 merged and deployed resumable Highlightly pagination. First post-deploy run at 21:45 UTC succeeded for a 190-result date using two pages.
- PR #403 merged and deployed deterministic source tie-break ordering for the D1 cooldown candidate.
- Production finance health still reported no missing returns, duplicates, amount mismatches, stake-count mismatches, balance mismatches or missing balance values.
- The latest 24h finance snapshot contains three settled official losses and zero wins, so production had not yet provided an actual winning-coupon payout example.

## Gap identified

Existing coverage checked:
- Pure coupon payout calculation.
- SQL statement construction for stakes and return upserts.
- Aggregate-only finance integrity queries.
- Production aggregate counters.

It did not execute the full `reconcileD1Coupon` flow in a test harness through:
1. Coupon status / odds / potential-return update.
2. Exactly one stake ledger transaction.
3. Exactly one return transaction for a win or void.
4. No return transaction for a loss.
5. Ordered recalculation of `balance_after`.
6. Idempotent retry of an already settled coupon.

## Test-only change prepared on a separate branch

Branch: `test/official-coupon-settlement-ledger-20261221`

- Expose the existing `reconcileD1Coupon` helper to the test suite; production call paths remain unchanged.
- Add a D1 transaction-batch mock that captures the actual SQL statements constructed by the production settlement helper and applies their state transitions in an in-memory ledger.
- Test a winning 3-leg JACKPOT with stake €5 and three 1.40 odds:
  - coupon becomes `won`;
  - stored combined odds are 2.74;
  - one €5 stake row;
  - one €13.70 return row;
  - final ordered ledger balance from an initial €100 deposit is €108.70.
- Retry the same settlement and assert the terminal coupon is skipped, with no second batch, stake or return.
- Test a lost coupon: one €5 stake row and no return row; final balance €95.
- Test an all-void coupon: one €5 stake row and one €5 return row; final balance €100.

## Test scope / honest boundary

This is a deterministic integration-style test of the production reconciliation helper with a D1-compatible mock batch, not a live Cloudflare D1 production transaction and not an authenticated Android UI test. The next release still requires:
- full CI and deployment checks;
- ongoing production finance integrity counters;
- one actual winning coupon in production with exactly one return transaction;
- authenticated Android verification of Coupons, History and Bankroll displays.

No production data, coupon or balance was changed by adding this test.


## Verification update — 2026-12-21 22:00 UTC

- The official coupon-ledger integration test was added on commit `0590ecd1b88b5cd0eeaf0c9b49a2d187ef3b8599` and is in production CI.
- It executes the production `reconcileD1Coupon` helper against a D1-compatible in-memory batch harness.
- Full suite now: **84 test files PASS, 879 tests PASS**; TypeScript, build, Cron handler validation and Wrangler D1 dry-run PASS.
- Cloudflare deploy run `50909309539` completed successfully; all four D1 databases were verified at 17/17 migrations.
- Test scenarios: winning 3-leg JACKPOT (€5 stake, 3 x 1.40) creates one €5 stake and one €13.70 return; recalculated €100 deposit balance becomes €108.70; retry is skipped with no duplicate ledger rows. A loss creates one stake and no return (balance €95). All-void creates one €5 stake and one €5 return (balance €100).
- Boundary: this is an integration-style mock of the production helper, not a transaction executed against production D1 and not an authenticated Android test.
- Production 22:00 UTC result sync completed `partial`: 400 due fixtures, 102 verified/reused results, 1 API-Football call and 3 skipped after provider RATE_LIMIT. The D1 cooldown query did not report a SQL or cooldown-state failure. No predictions or coupons were newly settled in this run.
- Finance integrity remained clean: no missing required returns, duplicate returns, lost coupons with returns, return amount mismatches, stake-count mismatches, bankroll balance mismatches or missing balance values.
