# MONEYBALL GLOBAL — direct provider fixture-ID recovery for G3

Date: 2026-12-24 (Europe/Brussels)

## Authenticated Android evidence (14:36)

The post-deployment G3 screenshot showed:
- owner history 722 / 60;
- validation model sample 72 / 30;
- untouched holdout 97 / 30;
- owner market quote rows read: 0;
- rows linked by canonical API-Football match ID: 0;
- rows rejected on timestamp/selection validation: 0;
- ODDS database available;
- complete owner 1X2 triplets: 0; validation/holdout market samples 0 / 30.

This confirmed the prior canonical-match recovery patch did not find rows. It did not prove that the owner had no saved odds; the lookup path itself needed correction.

## Root cause traced to the actual data writers

1. `persistD1ApiFootballHistoryRows` creates an independently keyed `matches.id` for each API-Football history event. The history record's `external_id` is the original provider fixture ID and its source is `API-Football-Global-History`.
2. The legacy `moneyball-movi-odds-sync` writer saves quotes with `provider='MoviOdds'` and `provider_fixture_id=String(fixture.id)`, where `fixture.id` is the API-Football fixture ID. Its quote `match_id` points to the original scanned match row in the odds store.
3. The previous fallback required an extra canonical `matches` row in the ODDS shard. The authenticated report showed that route resolving no rows. That dependency is not needed to identify a MoviOdds quote: the quote already stores the original API-Football fixture ID.

## Code correction in this branch

- Keep exact owner `match_id` lookup unchanged for targets that share the same internal ID.
- For `API-Football-Global-History` targets only, directly search existing provider odds by all three values: authenticated `owner_id`, provider `MoviOdds` or `API-Football`, and exact `provider_fixture_id = target.external_id`.
- Return the quotes under the history target's internal ID and kickoff so the same chronology checks apply.
- Do not match by team names, rounded kickoff, similar IDs, another owner's rows, `OddsPapi` fixture IDs, or synthetic/current prices.
- Add migration `0027_provider_odds_owner_fixture_idx.sql` with index `(owner_id, provider, provider_fixture_id)`.
- Add an on-deploy remote `EXPLAIN QUERY PLAN` check requiring the exact owner/provider/fixture lookup to use that index, and retain the exact internal-match-ID index check.
- Rename the Android counter to `Powiązane po ID fixture dostawcy` so it measures the direct original-provider-ID path.

## Local SQL regression probe

A SQLite fixture was built with:
- three `MoviOdds` 1X2 selections for owner A and API fixture 987654;
- a same-ID quote belonging to owner B;
- a same-ID quote from `OddsPapi`.

Result: exactly the three MoviOdds selections for owner A were returned. The other-owner and OddsPapi rows were excluded. `EXPLAIN QUERY PLAN` reported `SEARCH provider_odds USING INDEX provider_odds_owner_provider_fixture_idx (owner_id=? AND provider=? AND provider_fixture_id=?)`, without a provider_odds table scan.

This is a local synthetic regression probe, not production-row verification.

## Gates and invariants not changed

- 2024+ history cutoff, 17-match per-team lookback, minimum 4 prior matches per team, strict past-only history and chronological validation/holdout splits remain unchanged.
- Only saved prematch, unsuspended, named-provider/bookmaker 1X2 quote rows are considered. Quote time must be before kickoff and within 14 days; triplets must be complete from the same provider/bookmaker and within the existing timestamp tolerance.
- The G3 report remains read-only and sends no provider requests.
- No historical odds are backfilled from current API prices or public scores.
- No predictions, coupons, coupon legs, settlements, bankroll, or EUROPA records are written. GLOBAL coupon generation remains disabled until independent G3, G4 and G6 passes.

## Deployment verification required

- Moneyball CI exact-head tests, TypeScript, build and Wrangler dry-run must pass.
- All four production D1 databases must apply migration 0027 and report 27/27.
- Remote EXPLAIN must show the exact `provider_odds_owner_provider_fixture_idx` search.
- After deployment, the user must refresh authenticated G3 on Android. A G3 pass is not claimed until production owner quote rows and both market samples are actually present and all original gate rules pass.