# CP — EUROPA manual-only entry, bounded history import and Worker hot-path — 2027-01-01

## User-visible incident

- Android EUROPA scan returned `HTTP 503` from `POST /api/d1/scan/run`.
- Latest screenshot Ray ID: `a7311de2af865661-BRU`.
- Cloudflare message says the Worker exceeded CPU time or memory and was terminated. The screenshot does not distinguish CPU from memory.
- A separate read-only D1 preflight at 12:18:55 Europe/Brussels returned authenticated and all four DB bindings `OK`, with API-Football calls `0` and writes `0`. The incident is therefore not a basic four-database connectivity failure.
- No production scan or API-Football request was executed while preparing this repair.

## Confirmed page-entry trigger

The Matches page had two distinct EUROPA effects that could call `scan.mutate` without a user click:
1. Auto-resume of a pending EUROPA history continuation.
2. Auto-start / three-hour refresh based on `shouldRunEuropeDailyScan`.

Both have been removed from the live EUROPA page path. EUROPA fixture/history downloads now start only from the explicit scan button. The idle EUROPA page clock was also disabled. The manual button retains the same date, scope, odds and history parameters.

## Worker hot-path reductions

1. **Reuse Poisson inputs per fixture.** The quote-fallback eligibility pass and the prediction persistence pass previously repeated `summarizeTeamForm`, coverage and Poisson for the same fixture. A request-local cache now builds those once and reuses the result. Model formula and coupon gates are unchanged.
2. **Bound browser history transfer.** The browser first saves the complete provider response and its cursor in IndexedDB. EUROPA history rows are then posted to an authenticated Worker endpoint in chunks of at most 250. The main `/scan/run` request receives only compact history-import totals, not the full history array.
3. **Replay safely.** Each acknowledged chunk advances an IndexedDB cursor. An interrupted chunk is retried idempotently; completed chunks are not reposted. A failed main scan reuses the staged payload and completed history cursor without repeating API-Football GET requests.
4. **Selective archive lookups.** History persistence previously loaded every owner/source history match before matching the current chunk. It now queries only the requested provider fixture IDs in indexed groups of 80 using `(owner_id, source, external_id)`.
5. **Per-fixture prediction cache.** The main scan now reuses exact home/away form, coverage and Poisson results across fallback and persistence passes.
6. **Stage telemetry.** `[d1-scan-stage]` logs mark the last stage reached; bounded count logs record fixtures, history rows, quote rows, prior predictions and model-input cache hits. This enables exact Cloudflare Workers Logs diagnosis after a controlled request.

## Preserved invariants

- No changes to the production Poisson formula, probabilities or market calculations.
- No changes to candidate thresholds, calibrated probability gate, fresh quote requirements, EV thresholds, bookmaker selection or coupon composition.
- Minimum European history remains 10 verified matches per team and minimum model coverage remains 55%.
- API-Football key remains in browser local storage and is not included in Moneyball POSTs.
- Provider history is still restricted to eligible senior men's European competitions and results from 2025-01-01 onward.
- GLOBAL/G3 scope and coupon behavior are not changed by the EUROPA manual-only page trigger.
- No forced coupon generation or relaxed evidence gates.

## Verification required before production release

- Branch CI must pass unit tests, Deno, TypeScript, app build, Cron validation and Wrangler dry-run.
- Production Worker deploy must succeed.
- A later controlled Android acceptance run should confirm:
  - opening the EUROPA Matches page produces no `POST /api/d1/scan/run` and no API-Football request;
  - one manual scan is invoked exactly once;
  - history import cursors advance by bounded chunks;
  - the scan response contains compact imported-history statistics;
  - stage logs show the last completed Worker phase if a failure occurs;
  - predictions and any coupon IDs/legs are read back from D1 before reporting success.

A green build or successful deployment alone does not prove a full Android scan or coupon generation. No such claim is made in this checkpoint.
