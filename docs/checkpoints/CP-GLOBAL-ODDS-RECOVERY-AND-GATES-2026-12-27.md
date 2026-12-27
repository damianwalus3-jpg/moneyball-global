# GLOBAL odds recovery and production status — 2026-12-27

## Production code deployed

Latest main:
- \`41a989878e5dbb02673a28b0057f7eb29426dcec\`
- PR #678: API-Football Pro recent seven-day G3 importer.
- PR #679: shared API-Football rate-limit circuit breaker and cooldown persistence.
- PR #680: aggregate health visibility for the importer.
- Main CI: run 52165786479 — SUCCESS.
- Cloudflare deploy: run 52165786481 — SUCCESS.
- Four production D1 databases ready; 29/29 migrations applied in each.

Production health (last verified 2026-12-27):
- API_FOOTBALL_KEY configured; transport remains \`direct\`.
- Importer targets_total=22; targets_processed=0; targets_pending=22.
- Importer status=\`deferred\`, reason=\`API_FOOTBALL_SHARED_COOLDOWN_ACTIVE:results_sync\`.
- Shared result-sync cooldown until \`2026-12-27T21:30:46.000Z\` (22:30:46 Europe/Brussels).
- The target cursor is preserved; no odds calls are made while the shared cooldown is active.
- Importer will be reconsidered automatically on scheduled Worker invocations after the cooldown. Do not manually hammer API-Football during the block.

## Gate state — do not unlock the generator

Latest production G4 audit (run 52165983258):
- Gate PASS.
- 1,326 fresh quote rows, 8 Global fixtures, 65 bookmakers, 442 complete 1X2 triplets.
- This is operational quote coverage only; each actual candidate still needs its exact market/selection quote and model EV >= +3%.

G3 evidence:
- Last complete owner G3 read-only audit (run 52163059537; pre-#679/#680 deploy):
  - 1,757 eligible Global owner targets.
  - Existing evidence: 120 quote rows, 2 target matches, 20 complete bookmaker triplets.
  - 0 validation targets with quotes; 2 untouched-holdout targets with quotes.
  - Required minimum: 30 validation and 30 untouched holdout fixture triplets.
  - TipsAudit audit: 9,663 source rows, 9,594 valid, 0 exact target fixture candidates.
- Production API-Football importer currently sees only the latest 22 target fixtures in its seven-day provider retention window. This cannot by itself recreate older missing validation/holdout evidence.
- G3 remains BLOCKED until a new read-only audit proves 30+30 source-verified triplets.

G6 (run 52165983321):
- Actual gate is BLOCKED, despite the audit workflow itself succeeding.
- Reasons: NO_GLOBAL_COUPON, NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT, NO_GLOBAL_SETTLEMENT_IN_LAST_24H.
- No Global official coupon/settlement exists in the audit window. The finance mismatch counts are zero because there is no Global settlement sample.
- No synthetic coupon or settlement may be created to make G6 appear green.

## External source research and decisions

### API-Football Pro
Official documentation: https://www.api-football.com/documentation-v3
- Odds endpoint offers pre-match odds 1–14 days before kickoff, but only retains a rolling seven-day history; availability varies by league, season, fixture and bookmaker.
- Keep the new seven-day importer. It is not a full historical backfill and does not solve older G3 gaps.

### TotalCorner
Official API documentation: https://www.totalcorner.com/page/api
- 1,700+ leagues/cups worldwide; match archive back to 2014; timestamped odds movement for 1X2 and other markets across Bet365 and 20+ bookmakers.
- Free API trial is 30 requests for 24 hours, one trial per account; production access costs extra.
- Match odds history is retrieved per match ID. Thirty calls cannot demonstrate the required 30 validation plus 30 untouched-holdout fixtures. It may be used for a bounded feasibility test only if an account owner obtains the trial token; no token is present in Worker secrets or this repository. Do not infer a full G3 pass from a 30-call trial.

### Football Data Analysis (GitHub)
Repository: https://github.com/akareen/Football-Data-Analysis
- MIT-licensed repository advertises 1,285 leagues in 173 countries and 1.3M+ odds rows.
- Its described CSV schema contains country, league, match date/time, teams and 1X2 odds; the date/time is the match kickoff time, not an observed bookmaker quote timestamp.
- Consequently it cannot prove the price was captured pre-kickoff and is not acceptable as G3 timestamped evidence. Do not assign kickoff time or file update time as a synthetic quote timestamp.

### TipsAudit
Dataset: https://github.com/tipsaudit/track-record-public/tree/main/datasets
- CC-BY-4.0, but its latest public audit found 0 exact fixture candidates against this owner's Global G3 targets.
- Its snapshot files do not provide the full target bookmaker 1/X/2 market board. Reject for the current G3 sample.

### OddsRelay
Documentation: https://oddsrelay.io/docs/guides/historical-odds
- 14-day free trial with tokens, but historical price movements start 17 Oct 2026 in UK/Ireland and 16 Nov 2026 in the additional regions listed by the provider.
- The current Global owner sample includes older 2025/early-2026 matches, and the published region list does not cover all target countries. It is not verified to provide the required 30+30 coverage. It may be considered later for new/current evidence, not treated as a full historical replacement.

### Vigarchive Africa
Dataset: https://vigarchive.com/datasets/football-odds-africa/
- Technically strong timestamped Africa archive: 44,741 fixtures, 57 competitions, 18 countries/regions, 1,396,054 1X2 updates; timestamps are UTC.
- It costs USD 139 one-time, crypto-only, one-person standard research/model license; only a small sample is free.
- It is not a free solution and has not been purchased or imported. Do not initiate purchase without explicit owner approval.

### Hugging Face Asia/Africa timestamped odds dataset
Dataset: https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats
- Seven leagues (Algeria, China, Japan, Morocco, Saudi Arabia, South Korea, Tunisia), 17,689 matches; full package is commercial/paywalled, with a 20-match free sample.
- The sample is not enough for 30+30 and the seven-league scope is not a complete replacement for the owner's Global targets.

## Dedicated egress path (owner-controlled, not yet provisioned)

The repository includes:
- \`services/api-football-egress/README.md\`
- \`services/api-football-egress/setup-oci.sh\`
- \`services/api-football-egress/server.mjs\`

This is a tested OCI Always Free fixed-egress relay. However, no OCI tenancy, VM, reserved IP, hostname, relay bearer token or Worker proxy secrets exist in this session. The assistant must not fabricate these or create a billable cloud resource. The existing production health currently reports \`api_football_transport=direct\`.

Owner-side installation guide is in \`services/api-football-egress/README.md\`. When/if provisioned:
1. Use only a VM explicitly marked OCI Always Free and a Reserved Public IP.
2. Run the setup script from the VM/OCI Cloud Shell as described in README.
3. Store the generated API-Football relay token only in the VM's root-only environment file and Cloudflare Worker production secret \`API_FOOTBALL_PROXY_TOKEN\`; set \`API_FOOTBALL_PROXY_URL\` to its HTTPS origin.
4. Keep \`API_FOOTBALL_KEY\` as rollback.
5. Confirm health reports \`api_football_transport=dedicated_egress\` before one controlled API request.
6. This only addresses shared Cloudflare egress blocking; it does not extend API-Football's seven-day history retention.

## Next verified actions

1. Re-read production \`/api/d1/health\` after the shared cooldown expires. Confirm the importer starts and observe how many of the 22 targets return exact pre-kickoff 1/X/2 triplets.
2. Run the scheduled owner G3 read-only audit after new quotes are saved. It must separately count validation and untouched-holdout samples and pass 30+30 before G3 can pass.
3. Keep G4 candidate-level exact market/selection and EV >= +3% checks.
4. Keep G6 blocked until genuine Global official coupons have completed dual-source result settlement and finance reconciliation.
5. Keep the Global coupon generator locked and preserve EUROPA independently. No progress percentage increase without verified project-wide denominator and acceptance evidence.
