# CP — EUROPA Worker resource guard and quota-safe recovery — 2027-01-01

## Incident evidence

- Android screenshot at 11:53 Europe/Brussels returned HTTP 503 for `POST /api/d1/scan/run`.
- Cloudflare detail explicitly says the Worker exceeded CPU time or memory and was terminated. This is distinct from the ten-minute scan lease and from a D1 `D1_OVERLOADED` response.
- Request ray: `a730f85e4806206d-BRU`.
- No subsequent API-Football request was run during this repair work.
- The production D1 Insights artifact from deploy run `53127788713` was inspected. Its expensive-query summaries cover aggregate production activity across scopes and the 24-hour window. The two most expensive archive queries include GLOBAL public-source branches; they are not proof that those queries caused this EUROPA request. The report does show shared database load and confirms that broad archive reads deserve bounded handling.

## Code risks identified in the live EUROPA path

- The live scan requested optional European Elo shadow context for up to 40 leagues × 1,200 fixtures per league. The shadow is not part of live Poisson decisions or coupon selection.
- The live European archive helper could fan out into indexed per-target reads after a D1 resource-window error. That fallback can amplify database work exactly when the shared D1 resource window is already exhausted.
- Browser-side API-Football data was fetched before the Worker scan request, but the complete prepared payload was not durably staged. A Worker termination could therefore force a subsequent manual attempt to fetch the same provider pages again.
- The automatic stale-run retry could start a new scan without first proving that a prepared payload was available for replay.

## Changes in this branch

1. **Archive overload guard (EUROPA live only):** when the broad shared European archive read returns a D1 resource-window error, do not fan out into per-target retry reads. Return an explicit degraded reason and continue only with owner-verified history. Coupon eligibility still independently requires the existing 10 verified matches per team, at least 55% coverage, current fresh quotes, calibrated probability and EV thresholds.
2. **Optional Elo cost removed from live scan:** disable the non-decision Elo shadow archive query in the live Worker scan while production resource headroom is stabilized. This does not change the production Poisson forecast or coupon rules; Elo shadow analysis remains an offline diagnostic.
3. **D1 preflight before provider requests:** EUROPA checks the authenticated D1 scan preflight before making any API-Football request. If D1 is not ready, the client stops before provider quota is consumed.
4. **Device-local staged payload:** prepare the API-Football fixture/odds/history input, store it in IndexedDB, then POST it to the Worker. If the Worker terminates, the next manual retry reuses that exact payload and does not request the same API-Football pages again. If local persistent storage is unavailable, the client fails closed before provider requests.
5. **No automatic retry of interrupted scans:** a `started`, `failed` or `partial` EUROPA run now requires an explicit manual retry. A manual retry first checks the scan lease and then replays any staged payload. This prevents a background retry loop from repeatedly consuming provider requests.
6. **User diagnostics:** distinguish a replayed payload from a fresh provider pull, and explicitly report when optional shared archive history was skipped due to D1 resource pressure.

## Scope and invariants

- EUROPA live scan only for server-side archive and Elo changes.
- No changes to GLOBAL G3/G4/G6 paths.
- No changes to the production Poisson algorithm, model probabilities, market mapping, quote freshness, EV +3%, minimum odds, 10-match/team history gate, 55% coverage gate, coupon leg requirements, stake, bankroll or settlement.
- No synthetic odds and no forced coupons.
- No production scan or API-Football provider call was executed during this repair.

## Verification still required

- Branch CI must pass unit tests, Deno checks, TypeScript, app build and Wrangler dry-run.
- Production Cloudflare Worker deploy must succeed.
- After deployment, perform one authenticated Android EUROPA scan. Confirm: preflight status, provider request count, scan payload replay flag where applicable, archive degraded status if any, fixtures discovered/analyzed, odds page coverage, history counts, saved predictions and D1 coupon IDs/legs. Do not claim a complete scan or coupon generation until the Android runtime evidence confirms it.
