# MONEYBALL — full single-pass match analysis report

Date: 2026-12-21 (Europe/Brussels)

## Production release

- PR #392: https://github.com/damianwalus3-jpg/moneyball-global/pull/392
- Merge commit: `1118bd52057f3bbc5f1477462d8ec900f3f40463`.
- Branch: `fix/scan-market-rejection-breakdown-20261221`.
- PR-head Moneyball CI run #50818888281: SUCCESS.
- Post-merge main Moneyball CI run #50819237880: SUCCESS.
- Cloudflare production deploy run #50819237951: SUCCESS.
- Production Worker version: `d9a7d5e4-fe9f-49c9-9a4f-55efdb8c61a0`.
- Production URL: https://moneyball-global.damianwalus3.workers.dev/.
- Live health after deployment: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, API-Football key configured.
- All four production D1 databases — `main`, `predictions_a`, `predictions_b`, `odds` — verified ready at 17/17 migrations with zero missing tables.
- CI test suite: **759 tests passed across 80 files**; Deno geographic/Edge checks, TypeScript, build, generated scheduled-handler validation and Wrangler bindings dry-run all passed.
- Read-only production SQL smoke tests passed. No new D1 schema migration was needed.

## What the release does

### One complete scan where provider quota permits
- The previous PR #390 removed the artificial five-page boundary. One user-triggered scan now downloads all available API-Football odds pages sequentially, up to the existing hard limit of 100, subject to the confirmed provider daily and per-minute quotas and the existing 220 ms pacing.
- The backend evaluates all canonical future fixtures in the scan using the merged verified D1 history and shared European archive.
- If the provider limit is insufficient or a genuine request fails, the last successful odds page is retained in the safe cursor and the scan remains explicitly partial. The app does not label an incomplete scan complete or run coupons against it.
- A complete provider pagination does not guarantee that the provider supplies fresh odds for every fixture.

### One report per match
Each match card now uses the same saved pre-kickoff snapshot to show:
- expected goals for home and away teams and expected total goals;
- model history coverage and model method;
- each team's recent form, total/home/away history counts;
- history-source counts (shared archive and owner-verified D1);
- total, home and away averages for goals scored and conceded;
- xG averages only when the saved history contains valid paired xG observations, including the actual xG sample size;
- the exact last five prior team results, with date, opponent, venue and team-perspective score.

The expanded detail is one match-level section, not repeated for each 1X2 / Double Chance / Goals market. Invalid history values are omitted or shown as unavailable; they are not guessed.

### Explain every rejected market
Newly evaluated market proposals are classified by their first failed production gate:
1. model did not calculate a forecast;
2. insufficient verified history / model coverage;
3. probability at or below 65%;
4. no fresh confirmed pre-match bookmaker quote;
5. expected value below +3%.

The end-of-scan message and report distinguish a model/history rejection from a missing-price rejection. When model analysis ran but no fixture has a fresh quote, the UI explicitly says that the model analysis was performed but EV cannot be confirmed without a current price.

## Deliberately unchanged

- Production Poisson model, 730-day recency weighting, probabilities and calibration.
- Strict P >65% and EV >=+3% standard market gates.
- MAIN minimum odds 1.40, MEGA three-leg structure, JACKPOT conditions and separate TADZIA rules.
- Six-hour quote freshness, prematch/suspension checks and immutable first-confirmed odds lock.
- Fixed €5 virtual stake, coupon writes, settlement, bankroll, historical records and coupon thresholds.
- No extra API-Football request was triggered by deployment, no key was moved out of the user's Android browser, and no production match/coupon/finance records were rewritten.

The release improves scan completeness, analysis presentation and diagnostics. It does **not** by itself demonstrate improved prediction accuracy, coupon hit rate, ROI or profitability. The experimental model alternatives (league-relative Poisson, Dixon-Coles, Elo, temperature scaling and xG blending) remain unpromoted unless future predeclared chronological validation supports them.

## Remaining authenticated Android acceptance

The deployment itself did not trigger a user scan or consume additional API-Football quota. One authenticated Android `/mecze` scan after reload is still required to inspect:
- odds pages fetched / total and the complete/partial state;
- analysed fixtures and model-pick coverage;
- history coverage and the exact missing-history examples;
- the five-category market rejection breakdown;
- fresh bookmaker quote count, freshness and bookmaker identity;
- the automatic coupon report after all scan-readiness gates pass.

Preserve browser storage and the locally saved API-Football key. Do not paste the key into chat or repeat provider requests unnecessarily. A provider quota limit or unavailable fresh price must remain visible and must not be bypassed.

`production_cutover=false` remains. Supabase is preserved as the rollback source; this release does not claim that the full D1/Supabase cutover is complete.
