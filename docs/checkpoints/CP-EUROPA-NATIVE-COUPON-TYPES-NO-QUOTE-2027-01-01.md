# CP — EUROPA native coupon types without fresh-odds blocking — 2027-01-01

## User's clarified requirement

The user explicitly wants only the existing Moneyball coupon types and normal app sections: MAIN, MEGA, JACKPOT PRIME and TADZIA. A separate visible “kupony statystyczne” / “STATS” product category is not wanted. The EUROPA generator must finish its workflow without one missing quote blocking every other coupon family. Existing model, history, calibration, fixture, duplicate and scan-completion safeguards must remain intact.

## Production implementation

- PR #891: https://github.com/damianwalus3-jpg/moneyball-global/pull/891
- Merged to main on 2027-01-01 16:05:46 UTC.
- Merge commit: ede51202616b1ff4c5a1762ff2d1327f4283c033.
- Branch: fix/europa-native-coupon-types-no-odds-20270101.
- Changed files include the outcome-coupon planner and tests, EUROPA generator, coupon UI, D1 coupon API, D1 coupon parser tests, and coupon rejection policy/tests.

## Expected daily package

The fallback fills the same existing EUROPA daily targets, counting already-saved ordinary and legacy no-quote entries:
- 3 MAIN single coupons
- 1 JACKPOT PRIME ticket
- 2 MEGA three-leg tickets
- 1 TADZIA three-leg ticket

Fallback names use the normal Moneyball names, e.g. MONEYBALL AUTO MAIN, MONEYBALL AUTO JACKPOT PRIME, MONEYBALL AUTO MEGA and MONEYBALL AUTO TADZIA. The app shows these in the existing four categories and normal coupon history. Old MONEYBALL AUTO EUROPA STATS rows are counted toward the daily limits to avoid duplicates during transition.

Each fallback coupon family has its own write, receipt and read-back handling. A failed write for one family does not abort attempts for the other families. TADZIA uses its own outcome-only idempotency request namespace, distinct from the ordinary TADZIA daily request.

## Price and bankroll integrity — important distinction

Two record types share the same visible coupon categories:

1. Financial coupon with a confirmed price: unchanged existing path. It requires the exact fresh, confirmed prematch quote for the fixture/market/selection, revalidated by the server, plus the unchanged EV/type-specific odds rules. It keeps the existing €5 virtual stake and normal odds/AKO/return calculations.
2. No-price outcome-tracked fallback: created only when the price/EV financial path has no eligible coupon for that remaining slot. It uses the same native coupon type and app history, but is marked internally as source_class=PAPER. Odds, combined odds, stake and potential return are NULL; no bankroll transaction is written. It is settled from verified match results only. The UI says BEZ KURSU · BEZ STAWKI / Oczekuje na wynik · bez kursu rather than presenting it as a financial wager.

Do not convert a no-price PAPER record into a €5 financial coupon or invent AKO, EV or payout. A confirmed fresh price is still required for financial accounting.

## Gates preserved

- Active EUROPA prediction/model, eligible European fixture and supported market.
- Match must be scheduled, future, and on today's Brussels date for this daily fallback.
- Pending prediction, model evidence, team-history requirements (10 verified matches per team), model coverage requirements and calibrated probability above 65%.
- Duplicate/fixture reservation checks.
- JACKPOT no-price fallback still requires exactly three unique legs with calibrated probability at least 80%.
- MEGA, JACKPOT and TADZIA only produce complete three-leg batches; no incomplete three-leg ticket is saved.
- Ordinary financial thresholds are not reduced: MAIN odds minimum 1.40, normal EV minimum +3%, stricter JACKPOT/TADZIA EV rules remain in effect.
- TADZIA's +5% EV rejection is now group-specific, so failure for TADZIA does not discard an otherwise valid MEGA candidate.
- No changes to GLOBAL/G3 scope or release gates.
- The existing financial bulk cancel/refund flow excludes PAPER rows because no stake was taken.

## Tests and deployment — verified

- PR-head CI run 53163066590: SUCCESS.
- 154 test files passed.
- TypeScript passed.
- Application build passed.
- Generated Cloudflare Cron handler validation passed.
- Wrangler dry-run passed.
- Post-merge main CI run 53163260022: SUCCESS.
- Cloudflare deploy run 53163260079: SUCCESS.
- Production Worker URL: https://moneyball-global.damianwalus3.workers.dev.
- Deployed Worker Version ID: 9130148d-0a1c-471d-a8fe-e5c0527ccf72.
- No D1 migrations were needed; deployment correctly skipped migration/index verification steps because this PR changed no schema or indexes.
- Cloudflare Worker deployment succeeded; a Vercel Preview status is not the production deployment target.

## Still required — authenticated Android acceptance

The repository, CI and Worker deploy are confirmed. A real user-authenticated Android scan and D1 coupon read-back were not performed by this release job.

After refreshing the app on Android:
1. Open Matches → EUROPA and start one manual scan.
2. Let fixture, odds pagination and bounded history import complete.
3. Confirm the generator report shows independently processed MAIN, JACKPOT PRIME, MEGA and TADZIA outcomes.
4. Open Coupons and verify all created records are in the four normal categories/history, with the no-price marker only on entries that have no confirmed price.
5. Check each no-price PAPER record has NULL odds/stake/AKO/return and has not changed bankroll transactions.
6. Confirm financial tickets with real quotes still display the correct bookmaker, quote, EV, stake and calculated return.
7. Confirm actual result settlement later marks all records won/lost using verified results.

Do not claim the account-level Android end-to-end acceptance has passed until those checks and coupon/leg read-back from D1 are evidenced.