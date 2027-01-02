-- Roll back the optional wide index that exceeded the production ODDS D1 memory budget.
-- It is present only on databases where the earlier 0038 migration completed.
DROP INDEX IF EXISTS provider_odds_observations_owner_match_latest_idx;
