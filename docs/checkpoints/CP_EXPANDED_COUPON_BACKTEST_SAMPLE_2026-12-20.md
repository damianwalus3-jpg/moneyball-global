# CP — expanded chronological coupon backtest sample

Date: 2026-12-20 (Europe/Brussels)

## User-observed report

The authenticated Android report generated at 14:05 on 2026-12-20 showed:

- 200 target fixtures and 199 paired fixtures.
- 17,737 archived history-match uses.
- Owner account history eligible for 0/200 forecasts; the report correctly used the explicit synthetic control made from up to four previous public archive results per team. This is not the owner's own betting history.
- The MEGA package benchmark had 9 of 17 days with at least nine eligible unique fixtures. Development, validation and holdout each contained only 6 paired packages, far below the required 30 per validation and untouched holdout.
- Therefore the package benchmark correctly refused to approve a generator change. The 100.0% / 83.3% / 33.3% baseline figures are based on only six packages per block and are not reliable performance estimates.
- Coupon-qualified pick results were mixed by market and recency window. The public archive has no historical bookmaker prices, so none of these numbers establishes historical EV >= +3%, ROI or profitability.
- The 1X2 sample contained only five qualifying picks. It is not a robust basis for market-wide conclusions.
- Historical xG eligibility was zero targets in the displayed model-enhancement section; xG variants cannot be used to improve live picks yet.

## Root cause and change on this branch

The archive target query capped the full chronological report at 200 fixtures and at eight fixtures per league/season. This yielded too few dates with nine unique qualifying matches for the real daily package shape (three MAIN reservations plus six MEGA legs).

This branch:

1. Expands the chronological target cap from 200 to 1,800 fixtures.
2. Expands the per-league/season cap from 8 to 60 fixtures.
3. Updates the authenticated Matches-page methodology description and the regression assertions.
4. Pre-indexes archive history by normalized country before matching targets. The former target-by-all-archive-rows loop repeatedly normalized every archive country for every target; the country index avoids that repeated work while preserving newest-first order, country matching, exact pre-kickoff cutoff, team matching and the 80-match-per-team cap.

## Unchanged production safeguards

- No live prediction probability or model parameter changed.
- No coupon generation logic, odds freshness, EV >= +3%, probability >65%, market eligibility, stake or package composition changed.
- No real-money bets, database writes, synthetic odds or historical ROI were introduced.
- Each target still uses only archive results strictly before its kickoff.
- The report remains read-only. No API-Football request is made by the archive backtest.

## Required verification

- Full Moneyball CI must pass on this branch.
- The authenticated Android archive backtest must be rerun after deployment.
- Confirm actual target count, paired forecasts, distinct Brussels dates, days with at least nine qualifying fixtures, and paired MEGA packages for development / validation / untouched holdout.
- The diversified MEGA strategy still requires at least 30 paired packages in both validation and holdout, higher hit rate in both, and Brier no worse than 0.01 before it can even be considered for live promotion.
- A separate fresh-quote shadow evaluation remains required because public archive odds are unavailable.

## Decision

Do not change the live model or generator based on the 14:05 report. First obtain a sufficiently large, chronologically separated package sample and verify that the wider read remains within production execution limits.
