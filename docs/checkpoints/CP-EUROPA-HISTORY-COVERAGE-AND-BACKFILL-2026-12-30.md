# CP — EUROPA verified-history coverage and backfill decision
Date: 2026-12-30 (Europe/Brussels)
Scope: EUROPA only. No GLOBAL, odds, active coupon, bankroll or settlement changes.

## User goal
Have at least ten distinct verified, pre-kickoff results for each side of every candidate match before that match can be considered for an analytical coupon.

This cannot be guaranteed for every scheduled fixture: newly promoted/newly formed teams, competitions outside source coverage, and teams with fewer than ten eligible senior matches in the approved historical window may genuinely have fewer than ten results. Such fixtures must remain ineligible rather than receive synthetic history.

## Production data evidence
Latest public Cloudflare health read:
- European CC BY 4.0 public results archive: complete, 68/68 selected competitions, 36,087 final results, 28 countries, history beginning 2024-01-01.
- OpenFootball shared archive: 147/147 league-season rows complete, 30,410 imported fixture/result rows, zero failed rows in the health snapshot.
- All four D1 databases ready at 36/36 migrations, no missing tables.
- The two public result archives can overlap. Do not add their counts and claim that many unique fixtures without a canonical cross-source reconciliation.
- Earlier Android archive diagnostics (22:20 CET) showed 1,419 API-Football league-seasons, 149 complete, 1,270 queued, 548 without provider fixture coverage, and 6 errors to inspect. This is a dated queue snapshot, not a current live authenticated status response.
- The same Android scan reported 42 unique team lookups, 42 cache hits, 0 new team requests, 0 pending teams, and history transport complete. A team sample still showed 7 prior results with 0 shared-archive contributions. Transport-complete does not mean every team has 10 results.

## Existing history logic audited
- Shared archive reader uses the European public result dataset from 2024-01-01, the API-Football/OpenFootball archive from 2025-01-01, and only records with a final status and full-time score.
- Per-target history uses a strict pre-kickoff cutoff; recent verified form is collected up to 80 matches/team.
- Team matching is checked again with the repository's conservative team-name matcher after a broad indexed name search; country is explicit and must match.
- Owner/browser API-Football history uses up to 99 recent fixtures per team, validates exact team/country/senior-European status, and continues through provider seasons down to 2024 when needed. Partial cursors resume and duplicate provider fixture IDs are deduplicated.
- The 10-match coupon gate remains unchanged. Model coverage and probability gates remain unchanged.
- Shared archive import selection already prioritizes current/newest seasons. API-Football shared circuit breaker still stops the archive job on a 429/cooldown.

## Main bottleneck found
`runD1EuropeanArchiveBatch` was capped at one API-Football request per 15-minute cron run: 96 requests/day. This makes the queued historical league-season archive slow to fill even though the Pro subscription advertises 7,500 requests/day. The user's most recent scan screenshot displayed 7,347/7,500 daily requests remaining; an older checkpoint contains a contradictory low-remaining snapshot, so no subscription upgrade is justified until the next live quota read confirms actual consumption.

## Change on this branch
- Raise the bounded archive batch from one to two provider requests per 15-minute run (maximum 192/day).
- Add a one-second minimum gap between the two requests (<=1 request/second from this archive job).
- Keep existing shared cooldown/rate-limit breaker. If any call is throttled, the current run stops and the existing retry/backoff rules apply.
- Keep the one-catalogue-request-per-run rule and current/newest-season-first selection.
- Update the unit expectation from 96 to 192 daily archive requests.

At 192/day, the archive consumes about 2.56% of the API-Football Pro advertised 7,500/day limit. This is a bounded throughput increase, not an increase to per-team browser requests or odds traffic. It should reduce queue-fill time from roughly 13.2 days to roughly 6.6 days for a 1,270-request backlog, assuming all 1,270 rows are eligible, each takes one provider request, and there are no cooldowns/errors. Real completion will vary due catalog refreshes, unsupported scopes, retries, standings work and rate limits.

## Provider choice — no second purchase now
1. Keep the existing API-Football Pro key as the primary paid historical/fixture provider. The official pricing page lists all paid plans with all competitions and endpoints; Pro is $16/month and 7,500 requests/day; Ultra is $26/month and 75,000/day. Pro is enough for the planned 192/day archive ceiling if the shown remaining quota is current. Do not upgrade just to solve a queue/concurrency issue.
2. Keep the complete 68-competition CC BY 4.0 archive and OpenFootball archive as independently sourced, provenance-labelled supplements.
3. Do not buy Sportmonks yet. Its public Pro plan is €249/month for up to 120 selected leagues, with a 14-day paid-plan trial; historical data older than the three most recent seasons needs a one-time add-on starting at €29. It is a credible paid fallback for a demonstrated league gap, but the exact 68 competition/season/field coverage must be checked in its coverage finder before paying.
4. Do not buy football-data.org for this goal yet. Its 10-season ML Pack Light is €29/month but only 12 competitions; Standard is 30 competitions, Advanced 50, Pro 100. It does not beat the existing API-Football + public archive mix on value for the present 68-league scope.

Official provider pricing references:
- API-Football: https://www.api-football.com/pricing
- Sportmonks: https://www.sportmonks.com/football-api/plans-pricing/
- Sportmonks historical coverage notes: https://www.sportmonks.com/blogs/football-historical-data-coverage/
- football-data.org: https://www.football-data.org/pricing

## Data integrity and success definition
- Never synthesize scores, xG, results, odds or lineups.
- Never count duplicate fixture IDs as separate history observations.
- Only completed senior men's fixtures with valid full-time scores and kickoff earlier than the target can count.
- A match is history-ready only when both teams have at least 10 distinct eligible results. Otherwise report the precise blocker and exclude the match from coupon candidates.
- Keep source provenance, league/country scope and result verification.
- Do not claim that every European match is 10/10 until production per-fixture diagnostics show that.

## Validation / deployment boundary
- Change and test expectation are committed on `perf/europa-history-backfill-2x-20261230`.
- Full unit tests, typecheck, Cloudflare production deploy and live post-deploy health confirmation remain required.
- No production database writes or external provider calls were initiated by this change.
- This is not yet a production rollout and does not prove a higher 10/10 readiness percentage.

## Next verification
1. Pass focused archive-import tests and full repository validation on an available runner.
2. Merge only after validation passes; deploy the Worker.
3. Confirm the cron makes no more than two calls/run, keeps one-second spacing, still pauses under the shared 429 cooldown, and advances the current/newest season queue.
4. Compare per-fixture histories before/after, counting distinct valid source rows and reporting the number of matches with both teams 10/10, the remaining short teams and their exact competitions.
5. Only consider Sportmonks Pro trial for the remaining uncovered leagues after that exact gap list is produced.
