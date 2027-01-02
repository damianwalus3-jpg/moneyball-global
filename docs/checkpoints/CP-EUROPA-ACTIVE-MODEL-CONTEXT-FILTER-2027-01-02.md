# EUROPA generator context cap correction (2027-01-02)

## User-visible incident

After production deployment of PR #910, the user's Android screenshot showed:
- endpoint: `GET /api/d1/coupon-generator-context`
- diagnostic stage: `load_match_predictions_main`
- error: `COUPON_GENERATOR_CONTEXT_TOO_LARGE`
- Cloudflare ray: `a735726f9992b715-BRU`

This proves the bounded endpoint's explicit safety cap (2,000 prediction rows for each store) was reached in the main prediction database before scan execution. It was not an odds-provider, API-Football, or scan-run error.

## Root cause in PR #910 implementation

The first bounded-context implementation still selected all prediction model versions for target fixtures and imposed a 2,000-row cap. The browser generator later filtered predictions using `isActiveCouponGenerationModelVersion`, so old/inactive model rows were unnecessarily downloaded and counted against the cap. The query also retained a pending-only filter from an earlier edit, while the former full page passed all settlement statuses into the browser; this matters because no-vig market benchmark construction runs before the candidate's pending-status gate.

## Correction in this branch

Branch: `fix/europa-generator-active-model-query-20270102`

- Make the prediction SQL model-version filter exactly mirror the EUROPA browser policy:
  - exact `ACTIVE_MODEL_VERSION` (`MONEYBALL GLOBAL 3.8` currently);
  - `MANUAL*`;
  - `MONEYBALL D1 POISSON*`;
  - explicitly exclude any version containing `GLOBAL_BETA`.
- Remove the accidental `settlement_status='pending'` SQL restriction. Preserve all statuses for those accepted model versions, matching former full-page benchmark inputs. The existing browser candidate gate still checks pending status exactly as before.
- Increase the per-store fail-closed safety ceiling from 2,000 to 10,000 rows, while applying the model filter first.
- Reserve two D1 bind parameters (owner and active model version), so prediction match-ID chunks use 98 IDs and stay within D1's 100-parameter query maximum.
- Pass a remaining-cap-plus-one LIMIT to each successive chunk, preventing later chunks from over-reading the global per-store cap.
- Preserve the existing candidate ranking, calibration, odds evidence, EV gates, coupon composition, PAPER and bankroll rules. No other markets, bookmakers, fixture eligibility or thresholds were changed.

## Safety and verification

- Read-only scope reduction only; no D1 migrations/schema changes or production data writes.
- No production scan or provider/API-Football request was run during diagnosis.
- This checkpoint is an implementation record, not proof of CI/deployment or production acceptance.
- Required: full PR CI (tests, TypeScript, build, Cron, Wrangler), Cloudflare production deploy, post-deploy health read, then user-authenticated Android run of one EUROPA scan. Do not claim resolution until the Android scan completes and the report/coupon IDs/legs are verified.
