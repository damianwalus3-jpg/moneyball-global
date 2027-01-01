# Checkpoint — PR #904: neutral bookmaker selection for EUROPA

Date: 2027-01-01  
Repository: `damianwalus3-jpg/moneyball-global`

## User requirement

EUROPA must accept a real, valid pre-match quote from any supported named bookmaker. Bwin is one possible source, not a required or preferred source. Select the most recent confirmed quote for the exact fixture, market and selection. Do not invent prices, fall back to an older price because it is more attractive, or relax existing eligibility/EV/coupon checks.

## Implementation merged

- PR #904: https://github.com/damianwalus3-jpg/moneyball-global/pull/904
- Branch: `fix/europa-neutral-bookmaker-timestamp-tiebreak-20270101`
- PR head: `4635aebb53d84d6036e71fbd985f677140a83776`
- Merged at: `2027-01-01T21:38:54Z`
- Merge commit: `6b174b37e89ea504784314d02322f7decb0515b7`
- State: CLOSED / MERGED.

The historical quote ranking is now bookmaker-neutral:
1. `provider_polled_at DESC`
2. `captured_at DESC`
3. `price_timestamp DESC`
4. stable observation ID as a deterministic final tie-break only.

The same timestamp ordering is used in the D1 latest-observation query and in-memory selection. The `compareProviderQuotes` provider/brand preference was removed from this selector. Regression tests cover a later Unibet poll with the same capture time and an exact timestamp tie where Bwin must not receive priority. The newest eligible quote still goes through existing probability, minimum-odds and EV +3% gates; a failed newest quote is not replaced by an older higher-EV quote. Existing mapping, source, timestamp, suspension and financial integrity checks remain intact.

## CI / preview verification

- PR CI workflow run: `53202331606`
- Validate job: `164752120885`
- Job result: COMPLETED / SUCCESS.
- All 61 job steps completed successfully, including tests, TypeScript, app build, Cron handler validation and Wrangler Worker dry-run.
- Cloudflare PR preview deployment: SUCCESS, deployment ID `817c8b6c-6122-4370-ba1f-889aba53bf3e`.
- Preview URL: https://817c8b6c-moneyball-global.damianwalus3.workers.dev
- Vercel check: FAILED due to its free daily deployment cap (`api-deployments-free-per-day`, more than 100 deployments). Vercel is not the canonical Cloudflare Worker production deployment and this failure is not a test/build failure.

## Production verification — exact boundary

- Public production health endpoint read succeeded: https://moneyball-global.damianwalus3.workers.dev/api/d1/health
- Response reported `ok=true`, `schema_ready=true`, and all four D1 databases ready at 37/37 migrations with no missing tables.
- European results history reported complete: 68/68 leagues and 36,087 results from 2024-01-01. OpenFootball archive reported 147/147 complete league-seasons and 30,410 imported fixtures/results.
- Coupon finance integrity in the response reported 5 settled coupons with one correctly reconciled return each and zero return/ledger mismatches.
- `production_cutover=false` remains deliberate and must not be changed by this code-only quote fix.
- **Important:** the health JSON does not expose the running Worker commit/version. The response proves the production endpoint is healthy, but by itself it does not prove that the active production Worker contains merge commit `6b174b37e89ea504784314d02322f7decb0515b7`.
- No post-merge workflow run was returned for the merge SHA when queried. The production deploy workflow file is configured for pushes to `main` and manual dispatch, but a successful production deployment for this exact merge SHA has not been independently confirmed in this verification.
- Cloudflare dashboard active-version inspection was not completed in this session. Do not describe the PR preview as production.

## Remaining acceptance

1. Confirm in Cloudflare Dashboard that the active **production** Worker deployment is built from main including merge commit `6b174b37e89ea504784314d02322f7decb0515b7`; if not, run the repository's existing `Deploy Moneyball Global to Cloudflare Workers` production workflow.
2. From the authenticated Android browser, run one manual EUROPA scan. The browser-local API-Football key and user session are not available to CI; do not request the key in chat.
3. Verify fixture coverage, ODDS mirror stage, probe counters, and each quote's actual bookmaker/provider/poll/capture/price timestamps. Then verify any generated coupon's immutable quote IDs and D1 read-back. If no real quote exists, keep it missing and do not invent one.

## Progress accounting

- No whole-product completion percentage is recalculated by this PR.
- The separately documented 71.67% is a GLOBAL Stage 3 engineering-readiness metric only, not the total Moneyball application percentage.
- No model, G3 calibration, GLOBAL bookmaker flow or coupon/settlement acceptance gate is declared complete by this EUROPA quote-ordering fix.
