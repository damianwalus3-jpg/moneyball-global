# Moneyball — verified xG archive and shadow model evaluation
Date: 2026-12-20 (Europe/Brussels)

## Data collection
- Adds an independent API-Football fixture-statistics archive table keyed by stable fixture ID.
- The scheduled archive importer requests statistics for at most one completed API-Football fixture per 15-minute archive run (at most 96 per day), only after the season catalogue, fixtures and standings queue have no remaining work for that run.
- It stores xG by team ID, not response order. Full, partial, missing and error states are separate.
- Invalid, duplicated, unsupported, missing or out-of-range values are null, never zero.
- Missing/partial coverage is not eligible for model training. API errors receive retry backoff; plan-access errors are delayed to avoid repeated quota use.

## Model handling
- The live Poisson still runs without xG options and keeps the production 730-day recency weighting, history depth, P >65% and EV +3% gates unchanged.
- The experimental xG blend exists only as explicit backtest candidates at weights 20%, 35% and 50%.
- Each target requires at least four earlier complete xG matches for both teams. All inputs are strictly before kickoff.
- Candidate metrics are paired with the current 730-day baseline and reported in chronological development (60%), validation (20%) and untouched holdout (20%). Insufficient xG coverage yields no candidate forecast and is not included in its paired score.
- xG candidates remain visible in the backtest reports but are excluded from the existing one-window production promotion selector. They cannot be selected automatically for live promotion.
- xG cannot be promoted to production without consistent improvements across multiple later chronological windows, improved or non-worsening Brier/log loss, and sufficient coverage across leagues and seasons.

## Limitations
- API-Football fixture statistics coverage varies by competition and season. A missing xG response remains missing, rather than a synthetic estimate.
- This change does not yet add starting lineups, injury availability or live xG into the production scanner.
- This archive/backtest change is read-only with respect to live coupon creation, settlement, bankroll, current odds and the production predictor.
