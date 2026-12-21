# Stage 3 — repair API-Football cooldown query for Cloudflare D1

Date: 2026-12-21 (Europe/Brussels)

## Confirmed production evidence

- `main` before this repair: `9028871fd72f15513edf328f5f74a5a4f3f13291`.
- PR #400 merged; Worker `323bb540-fded-48a9-a744-ef2789318adc` deployed successfully.
- All four production D1 databases were ready with 17/17 migrations.
- Production result-sync run: `2026-12-21T21:00:46.000Z` to `21:01:21.462Z`, status `partial`.
- The new PR #398 redacted diagnostic exposed the exact SQL failure:
  `D1_ERROR: too many terms in compound SELECT: SQLITE_ERROR`.
- The API-Football cooldown query contained seven SELECT terms joined by `UNION ALL`. Cloudflare D1's documented maximum is five SELECT terms in a compound statement.
- The query is syntactically valid on stock SQLite; that explains why ordinary local SQLite tests did not detect the D1-specific limit.

## Production outcomes in the same 21:00 UTC run

- 406 due matches.
- 106 verified/reused results saved.
- 5 predictions settled.
- 2 coupons settled automatically.
- The D1 pending coupon blockers cleared: zero pending selection records, zero terminal-without-verified-result legs and zero no-recent-Highlightly legs at the post-run health read.
- Finance integrity counters: 3 settled official coupons in the last 24h, all 3 are losses with no payout; missing returns 0, duplicate returns 0, lost coupons with returns 0, return mismatches 0, stake-count mismatches 0, bankroll mismatches 0 and missing balances 0.
- TheSportsDB 429 circuit worked: 5 queries were attempted, 2 independent confirmations were received, 1 HTTP 429 was observed, and 277 remaining requests were skipped for this run.
- API-Football remained paused because the cooldown-read query failed; no API-Football request was sent.

## External evidence

- Cloudflare D1's current official limits page lists a maximum of five SELECT terms in a compound statement: https://developers.cloudflare.com/d1/platform/limits/
- Cloudflare's D1 observability guide recommends logging the thrown Error message, and documents D1 error prefixes / 7500 and 7429 diagnostics: https://developers.cloudflare.com/d1/observability/debug-d1/
- Cloudflare workerd issue #795 records the same `too many terms in compound SELECT` limitation on D1 when using more than five UNION terms: https://github.com/cloudflare/workerd/issues/795
- An independent developer's recent D1 write-up also describes local SQLite passing while D1 rejects compound SELECTs above five terms: https://jwatte.com/blog/uuid-primary-keys-sqlite-d1-query-plan-gate/

## Change prepared on a separate branch

Branch: `fix/d1-cooldown-query-within-five-select-terms-20261221`

1. Replace the seven-term `UNION ALL` with a `VALUES` CTE that contains five candidate rows:
   - the latest active or malformed result-sync cooldown,
   - archive catalog cooldown,
   - archive fixture cooldown,
   - archive standings cooldown,
   - archive xG statistics cooldown.
2. Each row uses a scalar subquery against the same original durable source. The outer query selects the latest unexpired cooldown.
3. Preserve the existing source labels, failure codes, latest-expiry ordering and fail-closed behavior.
4. Add a dedicated diagnostic classification `D1_COMPOUND_SELECT_LIMIT` for this exact failure.
5. Add a regression assertion that the cooldown query uses the `VALUES` CTE and contains no `UNION` / `UNION ALL`.

## Local SQL validation

Replayed the generated query shape against a local SQLite database using matching table/column definitions and representative result-sync/archive cooldown rows:
- A recent result-sync cooldown returned `results_sync / RATE_LIMIT`.
- A later archive cooldown correctly outranked it and returned `archive_catalog / RATE_LIMIT`.
- The generated query contains zero `UNION` tokens.

This is a local syntax/semantics check only. CI and production verification remain required.

## Release gates

- Full CI (83 test files), type-check, build, Cron handler verification and Wrangler D1 dry-run must pass.
- Merge and deploy only after green CI.
- The next production result-sync must report no `D1_COMPOUND_SELECT_LIMIT` / `COOLDOWN_STATE_UNAVAILABLE`, and the cooldown read must allow or block API-Football according to the real stored state.
- Confirm API-Football's 429 protection remains fail-closed and provider calls are paced/limited.
- Verify OpenMatchday ALB/BIH folders when pending matches from those competitions enter the selected 8-file rotation.
- Confirm a future Highlightly run after PR #400 shows `provider_date_selected`, `selected_date_is_coupon_priority` and `coupon_matches_selected_date`.
- Authenticated Android E2E for Coupons, History, Bankroll, Statistics and Tracker remains required.
- Do not set `production_cutover=true` or claim Stage 3 100% before the remaining release and Android gates pass.


## Release verification — PR #401

- PR #401 merged to `main` at commit `0394153f7f036c8eff1eb760923acf0929a4c568`.
- Full Moneyball CI: **83 test files PASS, 871 tests PASS**, TypeScript PASS, production build PASS, generated Cron verification PASS and Wrangler D1 dry-run PASS.
- Cloudflare Worker deployed successfully as version `5c1e5914-e648-4801-af3e-2193602ff067`.
- Production D1 verification: main, predictions A, predictions B and odds all ready, 17/17 migrations, no missing tables.

## Query replay using the Cloudflare D1 limit

Replayed the new `VALUES` candidate query in SQLite with `SQLITE_LIMIT_COMPOUND_SELECT=5` set explicitly:
- Result-sync cooldown returned `results_sync / RATE_LIMIT`.
- A later archive cooldown correctly outranked it and returned `archive_catalog / RATE_LIMIT`.
- Query contains zero `UNION` tokens.

This reproduces the relevant D1 compound-select cap in local SQL tests. A post-deploy production Cron is still required to prove the new query reads the actual production D1 rows correctly.

## Latest settlement / finance snapshot

- Production result-sync 21:00 UTC run settled 2 coupons and 5 predictions.
- The post-run health endpoint showed zero pending coupon leg match diagnostics and zero pending Highlightly diagnostics.
- Finance integrity counters: 3 official coupons settled in the last 24h, all 3 losses without return; missing required returns 0, duplicates 0, lost coupons with returns 0, return mismatches 0, stake-count mismatches 0, bankroll mismatches 0 and missing bankroll balances 0.
- TheSportsDB stop-after-429 circuit remained active: 277 further requests skipped after a rate limit during that run.


## Post-merge deployment of the D1 fix

- PR #401 merged at `2026-12-21T21:08:17Z` as `0394153f7f036c8eff1eb760923acf0929a4c568`.
- Post-merge Moneyball CI: **83 test files PASS, 871 tests PASS**; TypeScript, build, Cron bundle check and Wrangler D1 dry-run all PASS.
- Cloudflare deploy run completed successfully. Production Worker version: `5c1e5914-e648-4801-af3e-2193602ff067`.
- All four D1 databases verified: 17/17 migrations, no missing tables.
- The most recent recorded result-sync run in production health is still 21:00 UTC, which predates PR #401 deployment. The next 21:30 UTC scheduled result sync is the first production runtime verification of the new cooldown query.


## First production result sync after PR #401 — 2026-12-21 21:30 UTC

- Result sync completed `2026-12-21T21:31:46.698Z`, status `partial`, due 337.
- API-Football made 2 requests and skipped the remaining 2 date requests.
- It received an actual provider `RATE_LIMIT` response for 2026-12-20 and wrote a cooldown until `2026-12-21T22:00:46.851Z`.
- Crucially, no `D1_COMPOUND_SELECT_LIMIT`, `D1_SQL_SCHEMA_ERROR`, or `COOLDOWN_STATE_UNAVAILABLE` appeared in the production summary. The cooldown lookup successfully returned the provider's real rate-limit state.
- 39 results were verified/reused; 1 new dual-source confirmation. No predictions/coupons settled in that run.
- TheSportsDB: 1 request before 429, 262 further requests skipped.
- OpenMatchday rotation selected `HUN_1_nb-i`; the ALB/BIH folders were not selected in that run's eight-file budget.

This is the first production evidence that the D1 five-term query fix actually works. API-Football is still subject to genuine provider 429 cooldowns; the SQL bug is fixed, while provider shared-egress/rate-limit behaviour remains separate.


## Additional deterministic tie-breaker review

A final SQL review found that the three scalar subqueries for the result-sync candidate used the same cooldown value ordering but had no deterministic tie-breaker. If two rows had exactly the same `blocked_until_ms`, SQL could choose different rows for the returned timestamp, source and failure code.

A follow-up branch adds the same deterministic order to all three result-sync scalar subqueries:

`ORDER BY blocked_until_ms DESC, scheduled_at DESC, id DESC LIMIT 1`

The corresponding scalar-expression queries use the same `scheduled_at DESC, id DESC` tie-breaker. A regression test asserts that all three scalar subqueries include this ordering. This does not change the cooldown duration, source precedence, 5-minute fail-closed behaviour or query shape (still a five-row VALUES CTE, no compound UNION).


## PR #403 deterministic source ordering

- PR #403 merged at `2026-12-21T21:51:33Z` as `1d3e0fe5773fac1bf439598a322a4111b54606d3`.
- Full PR CI: **83 test files PASS, 876 tests PASS**, TypeScript/build/Cron/Wrangler checks all PASS.
- Cloudflare Worker deployed successfully as version `2ea1596c-6965-4bad-8b10-650f6604435f`.
- Four D1 databases verified ready: 17/17 migrations, no missing tables.
- The additional deterministic tie-breaker ensures the cooldown timestamp, source and failure code all come from the same result-sync row when cooldown timestamps are equal.
- The latest health read still shows the 21:30 UTC result-sync; the next 22:00 UTC main Cron will be the first automatic result sync after PR #403 deployment.
