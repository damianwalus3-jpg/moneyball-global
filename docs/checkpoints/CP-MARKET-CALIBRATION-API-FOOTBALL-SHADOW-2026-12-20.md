# Moneyball — market calibration and API-Football Pro shadow comparison
Date: 2026-12-20 (Europe/Brussels)

## Scope
This change adds measurement only. It does not change live Poisson probabilities, model thresholds, EV gate, bookmaker selection, coupon package, stake, or settlement.

## Market-selection calibration
- Read only accepted, verified and settled forecasts of the active D1 Poisson model from the main database and both prediction shards.
- Report each market/selection separately, not a pooled number that could let the eight GOALS selections dominate 1X2.
- Deduplicate by match + market + selection, keeping the latest recorded prediction.
- Report sample size, verified wins/losses, observed hit rate, mean predicted probability, binary Brier, log loss, and 5-point probability bands from 65% to 100%.
- Small samples below 30 are explicitly warned. This is a monitor, not an automatic recalibration or an instruction to change live probabilities.

## API-Football Pro comparison
- Compare complete Moneyball 1X2 vectors with API-Football Pro home/draw/away percentages for the exact same fixtures.
- All three Moneyball outcomes must come from the same scan_run_id, and each prediction timestamp must be strictly before kickoff.
- Require a verified final result, a complete normalized probability vector, and a provider snapshot captured strictly before kickoff.
- Require a unique highest-probability outcome for both sources; ambiguous or malformed forecasts are excluded.
- Report accuracy, multiclass Brier, log loss and top-probability calibration on the paired sample.
- A sample below 30 is marked insufficient. Even with 30+, it is reviewable only; it is not automatically blended into Moneyball.

## Data limits and next promotion gates
- API-Football Pro snapshots are currently a single latest pre-match observation per fixture; no full historical provider snapshot series is reconstructed.
- xG, confirmed lineups and injury availability are not integrated into the active D1 Poisson scan. The active scanner records these as unavailable; old Supabase functions and selected historical xG archives are not treated as a current, complete European feed.
- Do not use the shadow forecasts as production inputs until multiple chronological validation windows show a reliable paired improvement and calibration is not materially worse.
- Do not activate market-specific calibration until each individual selection has adequate samples and a chronologically separated development/validation/holdout test supports the adjustment.
- Existing Poisson 730-day live model and coupon constraints remain unchanged.

## Tests
The helper tests cover verified-settlement filtering, duplicate prevention, market/selection isolation, calibration score calculations, strict pre-kickoff Moneyball and provider snapshots, same-fixture scoring, normalized vectors, incomplete data, and minimum paired sample handling.
