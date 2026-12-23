# MONEYBALL — coupon-qualified prediction benchmark checkpoint

Date: 2026-12-19 (Europe/Brussels)

## Correct application and source of truth
- Repository: `damianwalus3-jpg/moneyball-global`
- Production source branch: `main`
- Work branch: `bench/coupon-threshold-selection-20261219`
- Scope: the D1-backed MONEYBALL GLOBAL application and its server-side prediction engine.
- This is not the separate `football-intelligence-ai` project, not `moneyball-global-web`, and not the archived `MONEYBALL_GLOBAL_3.x` HTML snapshots.

## Audit findings
- The live scan explicitly passes `EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM` (80) to `summarizeTeamForm`; it is not restricted to ten recent matches.
- Initial audit on 2026-12-19 found the production scan still using equal-weight Poisson. The subsequent benchmark and promotion below superseded that interim finding: the current live scan uses the validated 730-day recency half-life.
- The automatic coupon builder filters accepted predictions, upcoming Brussels-day fixtures, fresh confirmed prematch odds, no duplicate/pending match use, and EV >= +3%; it then sorts by probability.
- Existing safety and coupon rules are unchanged: probability strictly >65%, EV >= +3%, frozen first confirmed prematch odds, €5 virtual stake, MAIN 1 selection, MEGA 3 selections, JACKPOT combined odds target 2.80–3.00. No real bets.
- Existing model experiments for Elo, temperature calibration and league-strength shrinkage were not promoted to live because they did not demonstrate a reliable holdout hit-rate gain.

## Change on this branch
The archive backtest now evaluates a coupon-oriented outcome instead of relying only on general 1X2 accuracy:
1. Strict probability eligibility matches the live gate: probability >65% (65.0% is excluded).
2. The overall result counts at most one highest-probability qualifying pick per fixture, matching the package's no-reuse-of-match intent.
3. It also reports separate best eligible picks for 1X2, Double Chance and GOALS.
4. Per segment it reports eligible-pick count, wins, hit rate, coverage, average predicted probability, binary Brier score and calibration gap.
5. Equal-weighted 80-match Poisson is paired against recency-weighted 80-match candidates with 180-, 365- and 730-day half-lives, using the same target fixtures.
6. Every history is cut off strictly before the target kickoff; archive country filtering and the existing 2025+ history start are retained.

The result is exposed in the authenticated Matches page archive-backtest report and in the production read-only archive benchmark workflow.

## Candidate selection and live-promotion gate
- Choose a candidate only on the earliest development block.
- Require at least 30 qualifying picks on development.
- Rank by highest hit rate; break ties by lower Brier, then higher coverage.
- Evaluate the chosen candidate unchanged on the middle validation block and the untouched latest 20% holdout.
- Do not promote to the live scanner unless there are at least 30 qualifying picks on both validation and holdout, hit rate is higher than the equal-weight baseline on both blocks, and Brier is no more than 0.01 worse on either block.
- If the evidence fails this gate, keep equal-weight Poisson live and record the result. Do not select a model by looking at the holdout.

## Critical limitation
The public historical archive does not contain verified historical bookmaker prices. This backtest cannot reconstruct the live EV >= +3% filter, odds freshness, exact historical coupon combinations, profits, yield or ROI. It tests hit rate and probability quality of the high-probability pick pool, not actual historical coupon profitability.

## Verification status at checkpoint creation
- Engine, API response type, Matches UI, tests, benchmark script and workflow branch trigger were added on the feature branch.
- Full unit tests, TypeScript, production build, Wrangler dry-run and the production read-only archive benchmark are still required.
- No production D1 writes, D1 schema migrations, coupon/bankroll changes, live scanner change, or live model promotion were made.
- No authenticated Android end-to-end coupon scan/save or Cloudflare deployment has been claimed.

## Feature commits
- Engine/backtest coupon metrics: `1b9ac0bea5f76d2504e24168089f2875686bb5b6`
- API response typing: `f5f4c6864bfd6e9ed45188a3a2361ab41acab6c8`
- Strict threshold and outcome tests: `fe2834b3deb113808bec6e6d3ce2614a409369e9`
- Matches page report: `9f91319a7e2c76eb23f3dea7db5af39cf46a7f91`
- Coupon-specific benchmark output and predeclared selection gate: `251e437d1b8c57c3a8902962c73dbb045380292b`
- Read-only benchmark workflow trigger: `2f8fab8a1511db8ce0e46f9ea2e5707f484a3e37`

## Next required action
Run the feature-branch Moneyball CI and the read-only production archive benchmark. Only measured, development-selected validation and untouched-holdout results can authorize a production model change.

## Final archive benchmark result (run 50534012402, commit 57fe8126)
The production D1 archive-only benchmark completed successfully and read 1,466 paired fixtures across development, validation and untouched holdout.

The predeclared coupon-selection rule selected **Poisson recency half-life 730 days** on development:
- Development: baseline 695/883 = 78.7%; selected 730d 705/883 = 79.8% (+1.1 percentage points in the JSON's selected model record).
- Validation: baseline 262/294 = 89.1%; selected 730d 265/294 = 90.1% (+1.0 percentage point); Brier 0.1009 versus baseline 0.1056.
- Untouched holdout: baseline 239/289 = 82.7%; selected 730d 241/289 = 83.4% (+0.7 percentage point); Brier 0.1364 versus baseline 0.1403.
- Both validation and holdout have more than 30 eligible picks, hit rate improves on both, and Brier improves on both. The predeclared live-promotion gate is PASS.

The live scan now passes `{recency_half_life_days: 730}` to `calculatePoissonPicks`. This is the only production model change. It retains the existing 80-match history, country and kickoff cutoffs, strict P >65% coupon gate, EV >= +3%, odds freshness/locking, coupon construction, and €5 virtual stake. No history is truncated and no bookmaker/EV rule is loosened.

## Latest verification
- Read-only production archive benchmark: SUCCESS (run 50534012402).
- Moneyball CI before the live-scanner wiring: SUCCESS, 590/590 tests, TypeScript, build, cron validation and Wrangler dry-run all PASS.
- Live-scanner wiring commit: `642747804bb3bd0d3a326ac2be9cb3b9cb9874e3`; its own CI must pass before merge.
- Cloudflare preview for benchmark commit `57fe8126`: deployed at `https://fcff66ad-moneyball-global.damianwalus3.workers.dev`.
- Vercel preview is blocked by its free daily deployment cap; this does not block the Cloudflare Worker preview.
- Production main has not yet been changed/deployed. Merge the PR only after the latest commit CI is green.
