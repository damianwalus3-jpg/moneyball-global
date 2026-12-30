# EUROPA — probability-first model tracking

Date: 2026-12-30
Scope: EUROPA only. GLOBAL generation and gates are unchanged.

## Why this change

The 2026-12-30 Android scan at 22:19 CET reported 21 European fixtures, 19 odds-feed matches by exact fixture ID, 19 already-started/finished odds rows, zero mapped current pre-match quotes and zero active coupons. The existing active coupon writer still correctly requires a confirmed exact-market quote and EV. However, the product needed a way to evaluate model pick hit rate without depending on provider prices.

## What changes

- Adds a separate `MODEL_TRACKING` mode to EUROPA analytical proposal records.
- For each scan, proposes up to three independent one-leg MAIN selections, ordered by prior-only calibrated model probability and deduplicated to one pick per fixture.
- Keeps the established guards: active EUROPA model, eligible senior European match, future scheduled kickoff, raw P >65%, calibrated P >65%, both teams' verified history >=10, model evidence >=55%, valid market/selection.
- No odds, bookmaker, EV, stake, payout, coupon wallet entry or bankroll transaction is created for model-tracking picks.
- Server enforces at most three unique model-tracking picks per owner and target date. Repeated scans do not duplicate the same pick or exceed the daily cap.
- Model tracking is retained up to 90 days and loaded with its historical fixtures and results.
- Kupony view shows these picks separately and calculates hit rate only from independently verified final results.
- Existing `WAITING_FOR_ODDS` proposals remain a separate queue. The real coupon writer still requires a confirmed quote, existing price/freshness rules and EV; the promotion update explicitly excludes `MODEL_TRACKING`.

## Measurement

The hit-rate panel reports:
- number of model-tracking singles with verified results;
- wins among those verified singles;
- wins / verified results.

Unverified, missing or pending results are excluded. This metric is descriptive, not a guarantee of future performance. It does not report ROI because model-tracking rows have no stake or odds.

## Files changed

- `src/lib/coupon-proposal-policy.ts` and tests
- `cloudflare/migrations/0037_european_model_coupon_tracking.sql`
- `src/lib/db.ts`, `src/lib/d1-api.ts`
- `server/routes/api/d1/coupon-proposals.post.ts`
- `server/routes/api/d1/coupon-page-data.get.ts`
- `server/routes/api/d1/coupons.post.ts`
- `src/routes/_authenticated/mecze.tsx`
- `src/routes/_authenticated/kupony.tsx`

## Verification status

This checkpoint records the implementation on branch `feat/europa-model-coupons-success-tracking-20261230`. It is not a production deployment claim. CI, migration application, production health verification and an authenticated Android scan/result-settlement check remain required before calling it live.
