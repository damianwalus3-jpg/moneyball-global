# CP — EUROPA ELO 30% SHADOW CHALLENGER — 2026-12-28

## Objective

Collect production-like, fixture-level evidence for the chronological league-Elo challenger without changing the existing EUROPA Poisson decisions or automatic coupon generator.

## Why shadow only

The production archive backtest found a consistent improvement in raw 1X2 prediction metrics for a 30% league-Elo blend:
- Development: accuracy 47.2% -> 48.3%; Brier 0.6231 -> 0.6199.
- Chronological validation: accuracy 49.1% -> 49.8%; Brier 0.6083 -> 0.6054.
- Untouched holdout: accuracy 49.0% -> 50.1%; Brier 0.6063 -> 0.6043.

However, the coupon/MEGA comparison was not uniformly better: the candidate did not improve every block's package hit rate and the paired validation/holdout package counts were small. The 30% Elo challenger is therefore not promoted into MAIN or MEGA selection.

Separately, extending live European archive history from 2025 to 2024 was rejected by the read-only paired test: early development coupon hit rate fell, and holdout coupon hit rate also fell. Production European archive start remains 2025-01-01. Public archive rows have no historic bookmaker prices, so the archive comparison is not an EV/ROI test.

## Shadow implementation on this branch

1. Archive parser now preserves the exact positive European archive league_id.
2. Added a bounded, read-only league-context query:
   - only league IDs identified from current upcoming European fixtures;
   - full prior league fixtures, not a partial team-only subset;
   - completed results only;
   - strictly before the latest target kickoff;
   - at most 1,200 fixtures per league and at most 40 leagues per scan;
   - results are sorted chronologically before rating updates.
3. Added exact country/competition league resolution. A candidate is rejected if the exact archived league cannot be established or if either target team has fewer than three prior games in that league.
4. Added chronological Elo with initial ratings 1500, K=20 and +60 home advantage. Each fixture's Elo expectation is strictly pre-kickoff. The Poisson distribution uses the same production 730-day recency weighting, with Elo blending only the decisive 1/X versus 2 share at 30%.
5. The per-match data_coverage.european_elo_shadow object saves raw Poisson and Elo market probabilities, status, league ID and history counts.
6. Scan summary reports ready/unavailable counts and diagnostics. The app displays the comparison beside the standard prediction and explicitly labels it as shadow-only.

## Strict isolation

- The existing Poisson baseline still drives verdict, rejection reason, selected market, quote matching, EV, coupon eligibility and automatic MAIN/MEGA generation.
- No quote or EV is computed from shadow probabilities.
- GLOBAL analysis does not query or calculate this European Elo challenger.
- Minimum 10 verified matches per team, 55% coverage, P>65%, fresh confirmed prematch quote and EV>=+3% remain unchanged.
- The 2024 live history window remains disabled.
- No coupon, bankroll, stake, payout or settlement rows are changed.

## Validation — merged and deployed 2026-12-28

- PR #694 merged to main: d35fa578c96300d08ad3a1a64a6416c4ca1e2b55.
- Branch head cc63dda690b2490f72fda3f6b3bb6fc54e842870: **CI SUCCESS**, 1,551 tests across 130 test files; Supabase Edge Function type-check, D1 checks, TypeScript, build, Cron and Wrangler dry-run all passed.
- Cloudflare PR preview build 5b15b143-b689-4c6c-8cc4-60fe58681fec: **SUCCESS**.
- Main Cloudflare deploy workflow 52289660194: **SUCCESS**.
- Production Worker version c88b0df0-a046-4a37-930a-ea9f3e66e60f.
- Post-deploy D1/index checks: **SUCCESS**. All four production D1 databases are ready at 30/30 migrations with no missing tables.
- No D1 migration was required for this feature.
- No post-deploy EUROPA scan has yet populated shadow values for current fixtures. Run the next EUROPA scan to inspect actual per-fixture Elo shadow availability. The shadow remains excluded from live coupon decisions.
