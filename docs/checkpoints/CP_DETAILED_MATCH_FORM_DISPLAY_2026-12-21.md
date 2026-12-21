# MONEYBALL — detailed team form in match analysis

Date: 2026-12-21 (Europe/Brussels)

## Purpose

Match cards previously showed only the W/D/L summary (for example 6W · 2R · 2P), although the prediction snapshot already retained the exact last-five match records for each team. This made it difficult to inspect which games supported the model's form estimate.

## Change

- Each match card now shows one compact summary per team: form over up to ten prior matches, number of home/away games, and average scored/conceded goals.
- A collapsible section lists up to five recent games per team with date, opponent, home/away venue, team-perspective score and derived result.
- xG is displayed only when the stored historical row actually contains valid xG values; otherwise it is explicitly shown as unavailable.
- The history display is rendered once per match card, not repeated for each 1X2 / Double Chance / Goals market.
- A pure parsing helper validates dates, opponent names and score values. Malformed or incomplete rows are omitted rather than assigned guessed values.

## Preserved

- No prediction calculation, Poisson inputs, probability, calibration, EV, coupon criteria, odds, history or D1 records are changed.
- The details come only from the same pre-kickoff snapshot that was already used by the model; no extra provider requests are added.
- Missing xG remains unavailable. No xG, lineup, injury or shot statistics are inferred.

## Regression coverage

- Valid recent-match history, W/D/L derived from the actual score, home/away venue, xG absence, malformed rows and display-count limit.

## Release status

- Implementation and unit tests committed on branch `feat/detailed-team-form-match-analysis-20261221`.
- PR and Moneyball CI validation are pending.
- Not merged or deployed to production at this checkpoint.