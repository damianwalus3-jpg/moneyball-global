# EUROPA generator — bounded D1 context and exact write verification (2027-01-02)

## Incident

User Android screenshots showed:
- `GET /api/d1/coupon-page-data` returning HTTP 503.
- Cloudflare explicitly terminated the Worker because it exceeded CPU time or memory.
- A separate earlier attempt also showed transport failures on `POST /api/d1/scan/run` and `GET /api/d1/matches`; those requests were not proven to share the same root cause.

The generator was using the full coupon-page endpoint repeatedly: initial candidate load, optional post-evidence-refresh load, full-page readback after each financial/PAPER write group, and a final fingerprint read. The full route loads owner coupons, legs, linked predictions, historical matches and ledger aggregates. The user screenshot showed the failure before candidate counts or writes, so this is a confirmed bottleneck on the generator's read path, not a coupon rejection.

## Changes on this branch

Branch: `fix/europa-generator-lightweight-d1-context-20270102`

1. Added an EUROPA-only authenticated endpoint `GET /api/d1/coupon-generator-context?date=YYYY-MM-DD`.
   - Reads target Brussels-day and next-day matches only.
   - Reads target-day/active coupons only, then only their coupon legs and linked predictions.
   - Reads all predictions for the target fixtures from the main and two independent prediction stores; it does not change candidate status, model, calibration or ranking inputs.
   - Reuses the existing `buildD1CouponPageData` eligibility/normalization logic, including linked-prediction enrichment and the existing Europe fixture/coupon filter.
   - Omits full coupon ledger aggregates and match-result history because the generator does not use either in candidate selection.
   - Enforces explicit fail-closed caps: 500 target matches, 500 coupons, 2,000 legs, 2,000 linked predictions and 2,000 target predictions per store. Chunked ID reads leave room for the D1 owner binding.
   - Uses only idempotent D1 reads and the existing safe preflight overload retry.

2. Added an authenticated owner-scoped `GET /api/d1/coupon-batch-verification?ids=...` endpoint.
   - Returns only the specific saved coupon IDs and exact leg IDs requested by the write receipt.
   - Caps the request at 20 coupon IDs and 500 leg rows.
   - The existing client still verifies exact prediction IDs on every leg.
   - PAPER verification still requires `source_class=PAPER`, null stake/combined odds/potential return and null odds for every leg.

3. EUROPA in `/mecze` now uses the bounded generator context for initial candidate reads, evidence-refresh reloads and final fingerprint refreshes. Each write group uses exact coupon-ID verification instead of reloading the full coupon page.
4. GLOBAL deliberately retains its previous `/api/d1/coupon-page-data` read path; this task changes EUROPA only.
5. The full `/kupony` history view continues to use the original full coupon-page endpoint.

## Invariants

- No D1 migrations/schema changes, production data changes or direct production scan were performed in this branch.
- No API-Football request was triggered by code preparation.
- No change to model probabilities, market benchmarks, calibration, odds source or freshness, 10/10 history, 55% evidence coverage, P>65%, EV +3%, minimum odds, MAIN/MEGA/JACKPOT/TADZIA composition, PAPER rules, €5 virtual stake, bankroll, result verification or settlement.
- No real-money betting, fabricated odds/data, secret changes or production writes.
- GLOBAL/G3/G4/G6 behavior is unchanged by the code path.

## Verification required

- Run the exact branch CI: unit tests, Deno checks, TypeScript, app build, Cron validation and Wrangler dry-run.
- If CI passes, create/review PR and deploy via the existing Cloudflare production workflow.
- Post-deploy read-only D1 health check.
- User authenticated Android E2E remains required: reload the app and run one EUROPA scan. Confirm the full scan, generator report, persisted coupon IDs and exact legs. Do not claim user-visible resolution until that succeeds.
- The earlier `/scan/run` and `/matches` transport errors still require exact post-deploy user-session verification; the screenshot's latest confirmed HTTP 503 was `/coupon-page-data`.
