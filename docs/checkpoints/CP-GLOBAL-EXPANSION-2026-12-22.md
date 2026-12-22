# MONEYBALL GLOBAL expansion — checkpoint 2026-12-22

**Repository:** damianwalus3-jpg/moneyball-global  
**Base:** main at cd4abef748481c45fd9df82fb537b6a406cedaee  
**Work branch:** feat/global-history-depth-20261222  
**Purpose:** Expand worldwide senior men's match analysis in independently isolated GLOBAL mode, then introduce verified global odds and separate GLOBAL coupons without weakening Europe.

## Research basis

- Official API-Football v3 documentation: league catalogue exposes competition coverage; fixtures/history are provider endpoints; pre-match odds are paginated (10 records/page), usually available 1–14 days before kickoff, updated about every 3 hours, with only 7 days of odds history. https://www.api-football.com/documentation-v3
- API-Football's 2026 getting-started guide describes coverage variation by competition, per-league coverage flags, /fixtures, /leagues, /odds, /odds/bookmakers, and quota-aware polling. https://www.api-football.com/news/post/how-to-get-started-with-api-football-the-complete-beginners-guide
- Provider guidance says never expose API keys in frontend/public repositories; Moneyball continues to keep the API-Football key in the user's browser and sends only bounded, validated results to the authenticated D1 endpoint. https://www.api-football.com/news/post/how-to-get-all-data-from-a-league-with-api-football

## Existing architecture verified before changes

- GLOBAL Beta currently scans worldwide provider fixtures and the league catalogue, but is deliberately GLOBAL_BETA_ANALYSIS_ONLY: no bookmaker odds, no betting approvals, no coupon generation and no European settlement.
- Existing history eligibility requires senior men's fixtures, explicit country and competition, League/Cup provider classification, completed FT/AET/PEN scores, exact-country matching, and a 2024-01-01 lower bound.
- Global team history is separately namespaced from European history, opt-in, quota checked using API-Football /status, capped at 10 team requests per scan, and cached locally for 12 hours.
- Global Beta forecasts carry global_analysis_only=true; European coupon eligibility and European settlement explicitly reject them. These protections must remain intact until the separate global betting/settlement pipeline is independently implemented and tested.
- Europe remains the default and its scan, odds, coupon, and settlement paths must not be changed by Global work.

## Work completed on this branch

### PR scope — deeper global team history

- Increase the per-team history window from 10 to 20 most recent fixtures, still accepting only eligible completed senior men's results on/after 2024-01-01.
- Keep the existing hard cap of 10 per-team API requests per manual scan, existing /status subscription/quota checks, 220 ms pacing, and 12-hour isolated global cache.
- Update the Android explanatory copy and regression expectations.
- No new provider quota, paid service, database migration, production data write, coupon, odds request, settlement, bankroll, or key change was made.
- This improves historical depth per retrieved team; it does not claim that every world fixture now has enough history.

## Ordered implementation roadmap

1. Global fixture coverage and history completeness: audit provider league catalogue and all discovered worldwide fixtures; expose per-country/competition totals, history coverage, pagination and resumable progress; keep scope to senior men's domestic leagues/cups plus the explicitly approved continental senior club competitions. Never treat missing provider coverage as a negative result.
2. History backfill and quality: safely continue per-team history retrieval within actual daily/per-minute quota; increase coverage progressively; preserve 2024 lower bound, country/type/gender/team validation, dedupe and separate global source namespace. No cross-country borrowing.
3. Global model validation: ensure Poisson inputs use chronological verified history; report 5/10/20 match form, home/away splits and sample size; calibrate by competition only with sufficient samples; never manufacture xG or lineups.
4. Global odds ingestion: add an explicitly selected Global betting scan mode, separate from analysis-only Beta. Fetch bookmaker catalogue and pre-match odds with complete pagination, fixture identity matching, bookmaker/market/selection mapping, timestamp/freshness/suspension checks and per-country coverage. Preserve API quota and rate-limit cooldowns.
5. Global betting decisions: apply existing probability/EV/calibration rules without lowering thresholds; require fresh named bookmaker quotes and immutable same-scan quote snapshots.
6. Independent Global coupons: separate GLOBAL_MAIN / GLOBAL_MEGA / GLOBAL_JACKPOT identities and idempotency keys; strict owner scope, market/selection dedupe, fixture policy, exact quote snapshots and €5 stake; do not mix Europe and Global coupons.
7. Global settlement and finance: independent verified result source matching, settlement eligibility, exactly-once ledger updates, owner isolation, finance integrity and real-device E2E.
8. Android UX and operational gates: Polish reports with discovered/eligible/analyzed/history/odds/coupon counters, explicit reasons, resume controls, no false completion; reload and verify on the authenticated Android device.
9. Release gate: PR-head tests, TypeScript, build, Worker preview, post-merge CI, Cloudflare deploy and authenticated Android runtime evidence. Keep production cutover unchanged until all existing finance/backup/owner-isolation gates pass.

## Safety invariants

- Do not lower existing probability, EV, quote freshness, bookmaker, coupon, stake or settlement thresholds.
- Do not borrow European history for Global predictions or Global history for Europe.
- Do not generate a coupon from analysis-only rows or a missing/stale/unsuspended quote.
- Do not bypass provider rate limits, expose keys, raise subscription quotas, or provision paid infrastructure.
- Do not increase progress percentages from code/CI alone; use verified gates only.

## Current status

- Branch contains a bounded history-depth improvement, regression expectations, Android explanatory copy and this staged roadmap.
- PR #468 is open. Moneyball CI run 51034125766 was triggered against the earlier PR head and is still in progress; because the branch was updated after that run checked out its commit, a fresh exact-head CI result is still required. Vercel reports its existing 24-hour deployment rate limit; this is not a Moneyball build result.
- Stage 3 remains at the last canonical checkpoint value until the existing Android/production E2E gates are verified.