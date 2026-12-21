# Stage 3 — Highlightly historical active-coupon queue repair

Date: 2026-12-21 (Europe/Brussels)

## Confirmed production baseline

- `main`: `5d0bcf23b59fa7775fdc36c164b933b3d1d35a64`
- PR #396 deployed successfully to Cloudflare Worker `800d907b-8dda-4ba5-82e3-e68eee6bf0a0`.
- All four production D1 databases remain ready with 17/17 migrations.
- The last visible automatic result sync still shows 2026-12-21 20:00 UTC, because the next `*/30` result run had not yet written a newer record at the time of this checkpoint.
- Production finance integrity counters remained clean, but two active MEGA coupons still had five unresolved legs.

## Root cause found in code

The main D1 result settlement queue uses the shared `D1_PENDING_RESULT_LOOKBACK_MS = 180 days` window. However, the separate Highlightly sync built its own general candidate queue from only the last seven days:

`fromIso = now - 7 days`

It queried active coupon match IDs, but then resolved those IDs using that same seven-day cutoff. Consequently, an active coupon leg whose match was older than seven days could be in the main settlement backlog but was silently excluded from the Highlightly observation pipeline. It would be continually classified as having no recent Highlightly observation despite remaining an active coupon obligation.

## Change prepared on a separate branch

Branch: `fix/stage3-highlightly-coupon-history-20261221`

1. Preserve the existing seven-day lookback for general Highlightly background matches.
2. Reload only match IDs belonging to active coupon legs using the same 180-day cutoff as the main result-settlement pipeline.
3. Merge those coupon-linked fixtures into the Highlightly candidate batch, deduplicate by canonical match ID and keep deterministic kickoff ordering.
4. Existing active-coupon date rotation now includes those historical coupon dates, so the existing 2-page / 100-record per-page limit is unchanged.
5. The sync summary now records how many coupon-linked fixtures were loaded and how many coupon-priority dates were available. This makes the next production run auditable.
6. No match outcomes, coupon statuses, stakes, returns or bankroll balances are modified by this queue change. A score still must match exact team pair and kickoff and be independently confirmed by the second source.

## Tests added

- Background candidate cutoff stays seven days.
- Active coupon candidate cutoff stays 180 days.
- Historical coupon fixtures are merged into the queue without duplicate IDs.
- An older coupon date outside the general seven-day batch is selected in the reserved coupon-priority slot.

## External research notes

- API-SPORTS says shared serverless egress IPs can trigger API-Football rate-limit protection even when the API key itself has remaining quota: https://www.api-football.com/news/post/avoid-rate-limit-and-suspension-issues-with-shared-ips
- TheSportsDB documents HTTP 429 and a one-minute wait before retry; its developer forum also asks clients to stay at or below two requests per second: https://api.thesportsdb.com/docs/api and https://www.thesportsdb.com/forum_topic.php?t=5749
- ESPN's public soccer league dropdown is a community-observed endpoint, not a stable official developer contract. The live catalogue did not expose the missing Balkan/Maltese/San Marino/Gibraltar league slugs inspected during this audit. Do not invent ESPN codes or relax exact result matching.
- The repository already contains a zero-infrastructure-monthly-cost API-Football dedicated-egress relay for an OCI Always Free VM. Production health still reports `api_football_transport=direct`; connecting that relay requires a real fixed public IP, HTTPS hostname and Cloudflare Worker URL/token secrets. Do not enable it until the relay health endpoint is healthy and authenticated end-to-end verification is performed.

## Remaining Stage 3 gates

- Validate this PR with CI, TypeScript, build and Worker dry-run; merge and deploy only after green checks.
- Inspect the first post-deploy Highlightly run for non-zero `coupon_pending_matches_loaded` and `coupon_priority_dates_available`, and verify it actually queries the oldest active coupon dates.
- Inspect the first new D1 result-sync run for `api_football_cooldown_diagnostic`. If it still fails closed, use the diagnostic class to locate the real underlying D1 error.
- Connect dedicated API-Football egress only after the user has provisioned an Always Free OCI VM and HTTPS endpoint. No paid infrastructure is authorized.
- Independently verify real final scores from two sources and trace at least one actual coupon through prediction, coupon leg, exactly one ledger payout (or no payout for a loss), and bankroll balance.
- Authenticated Android E2E for Coupons, History, Bankroll, Statistics and Tracker remains required.
- Do not set `production_cutover=true` or claim Stage 3 100% before these gates pass.


## Scheduled runtime validation — 2026-12-21 20:45 UTC

PR #397's first post-deploy Highlightly run was observed at `2026-12-21T20:45:26Z`, completed `20:45:35.091Z`, status `success`.

- `coupon_pending_matches_loaded=10`
- `coupon_priority_dates_available=2`
- `provider_pages_fetched=2` (existing page budget preserved)
- `matched_fixtures=1`
- `verified_results_saved=1`
- `predictions_settled=0`
- `coupons_settled=0`

This proves the 180-day active-coupon queue was loaded in production and the Highlightly run completed. It does not yet prove that one of the five pending coupon legs was matched or settled; the pending leg diagnostics still reported five terminal fixtures without verified results and no recent Highlightly observation.

The same health read continued to show the last automatic result-sync row at `20:30:46Z`, before PR #398 and PR #399 were deployed. Therefore it cannot validate PR #398's redacted D1 diagnostic / stop-after-429 circuit or PR #399's Albania/Bosnia OpenMatchday mappings.

## Subsequent production releases

- PR #398 merged at `aecee7657a608f200687e3c68ae0fcc5d6a42c3a`; Worker version `a007d383-fa2e-42e7-8ee1-3c2503474177`. CI and deployment passed; 4/4 D1 databases ready 17/17.
- PR #399 merged at `865ea2a3f6774cecf8694326962ce46f435ba390`; Worker version `ce4cf417-f03c-4987-ac97-014ce3d07aba`. Post-merge CI and deployment passed; 4/4 D1 databases ready 17/17. Added OpenMatchday mappings for Albania Superliga and Bosnia Premijer/WWin Liga, with explicit non-mapping for unavailable Albania 1st Division and Malta FA Trophy.

## Further observability prepared

The following PR adds aggregate Highlightly audit fields so the next live run can show not just the available priority-day count, but whether the selected date was actually coupon-priority and how many active-coupon fixtures were included in that selected date:

- `provider_date_selected`
- `selected_date_is_coupon_priority`
- `coupon_matches_selected_date`

No team names, coupon IDs, owner IDs, result scores or bankroll amounts are exposed by these counters.
