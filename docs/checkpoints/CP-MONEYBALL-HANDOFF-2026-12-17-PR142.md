# Moneyball Global — handoff checkpoint (2026-12-17)

## Repository and production
- Repository: https://github.com/damianwalus3-jpg/moneyball-global
- Branch: main
- Production app: https://moneyball-global.damianwalus3.workers.dev/login
- Matches page: https://moneyball-global.damianwalus3.workers.dev/mecze
- Stack: Cloudflare Workers + four D1 databases.
- User works only from Android; all workflows must be cloud/mobile friendly.
- Do not use TinyFish.
- Paid API-Football Pro key is configured; never ask user to paste the key into chat.

## User's required product behavior
- Show all available European senior men's football fixtures for each day, not only top leagues.
- Include domestic senior leagues/cups and UEFA competitions; exclude women's, youth, reserve and development fixtures.
- Show every eligible match even if there is not enough history or no odds; explain why a prediction/approval is unavailable.
- Provide forecasts where evidence permits across 1X2, double chance, goals and BTTS.
- Record accepted/rejected picks and reasons.
- Use bookmaker odds from any supported bookmaker; do not limit to Bwin.
- Freeze the first confirmed pre-match quote; do not silently replace it later.
- Coupons: €5 stake, show gross return and net profit; singles and MEGA of 3 distinct matches; MEGA only when 3 eligible picks exist.
- Coupons must only use approved picks with fresh confirmed bookmaker quotes and unique matches.
- Preserve evidence thresholds; do not fabricate predictions/odds or weaken freshness/EV/quality controls just to fill coupons.

## Completed changes and verified states
### PR #141 — all European senior fixtures
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/141
- Merged to main; merge commit: 92f6071bfa55d168809d5e2513c1b2781c0fe259
- CI run 50036829263: SUCCESS.
- Main CI run 50036992215: SUCCESS.
- Cloudflare deploy run 50036992231: SUCCESS.
- Expands API-Football scope to UEFA member countries and senior league/cup/UEFA competitions.
- Keeps non-API-Football source eligibility rules separate; women's/youth/reserve/development exclusions remain.

### PR #142 — align D1 history ingestion with expanded European fixtures
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/142
- Fixed first two CI failures. First failed due to a missing isGeographicEuropeCountry import; second had same type-check issue after intermediate edits.
- Final head commit tested: 121fa020519af90a084e28be82c41d14076887a4.
- CI run 50037544830: completed SUCCESS (35 test files / 239 tests passed; type-check and remaining CI steps passed).
- Merged with squash; merge commit: 4bcd5f947742bc47dbed94ddb99e2b9fb7175d37.
- Fix updates server-side API-Football history ingestion to accept the expanded European football scope, while preserving FootyNomad's previous geographic-Europe domestic-league filter.

## Important known engine constraints / blockers
- Poisson model currently requires at least 3 verified completed matches for each team to calculate model picks.
- Scan approval currently additionally requires at least 4 verified matches per team and model coverage >=55; coverage is 15 points per team match, capped at 75. Three matches produce a forecast but insufficient coverage for approval.
- Probability must exceed 65%; EV must be at least +3%; fresh confirmed bookmaker quote is mandatory.
- If history is insufficient, UI should still show the match and explain missing evidence. Do not invent probability/odds.
- Need audit whether every imported API-Football match's historical results are actually saved and visible to Poisson engine after PR #142.
- Need audit how missing-history matches are represented: current scan uses placeholder market rows when Poisson has no output; ensure UI distinguishes 'no forecast' from real forecast, and does not treat placeholder as a prediction.
- Need audit coupon generation, immutable quote lock, fresh odds timestamps and €5 payout calculation end-to-end.

## Production/API verification limitations
- Prior production checks confirmed API-Football key configured and API returned fixtures, but earlier diagnostics showed provider odds unavailable for preferred bookmaker IDs; user permits any bookmaker.
- One earlier controlled scan showed: 2 matches, 6 predictions, 0 fresh odds, 6 rejected, provider_error. Later diagnostics and code have changed; re-check current behavior before relying on old figures.
- Browser /mecze uses an API-Football key saved locally in the user's phone browser storage (the 'Zapisz na tym urządzeniu' action). Worker secret alone does not populate browser localStorage.
- Do not claim a live scan succeeded unless it is confirmed from real production data. Assistant cannot read the user's phone localStorage or directly inspect production D1 rows through current GitHub tools.
- Vercel deployment rate limit is non-blocking; Cloudflare is the production deployment target.
- GitHub Actions limit was previously a concern, but recent CI runs completed; avoid unnecessary workflow reruns.

## Immediate next actions
1. Verify main CI and Cloudflare deploy triggered by PR #142 merge; do not claim deployment until both are completed successfully.
2. Inspect latest main version of server/routes/api/d1/scan/run.post.ts, src/lib/api-football-browser.ts, server/utils/d1-prediction-engine.ts, and the match/coupon UI.
3. Audit the entire pipeline: API fixtures -> European competition filtering -> per-team recent history -> D1 match_results -> Poisson outputs -> predictions A/B shards -> odds provider ingestion -> quote freshness/immutable lock -> accepted/rejected decisions -> coupons -> settlement/bankroll.
4. Fix any remaining code issues through small PRs, run CI, merge, deploy Cloudflare, and verify statuses.
5. Once code is ready, perform exactly one controlled production scan using the user's phone/browser configured API key; verify all match counts, history coverage, bookmakers/quotes, prediction statuses and coupon output. Do not repeatedly consume API quota.
6. If a user action is essential, give one concise phone instruction and request screenshot of result; never ask for API key.

## Current exact state at checkpoint creation
- PR #141 merged/deployed; Cloudflare deploy success.
- PR #142 merged after CI success; merge SHA 4bcd5f947742bc47dbed94ddb99e2b9fb7175d37.
- Post-merge main CI/deploy for PR #142 still needs verification.
- Real production scan and end-to-end coupon verification are NOT yet confirmed.
