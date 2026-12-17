# MONEYBALL automatic coupon retry v2 — checkpoint
Date: 2026-12-17

## Production state
- PR #165 merged as commit 93850e0e5010c2569406a13a4fb7f1346f8bbf23.
- Main CI run 50070826075: SUCCESS.
- Cloudflare deploy run 50070825886: SUCCESS.
- Production D1 migrations on all four databases and verification of eight migrations: SUCCESS.
- This proves deployment, not end-to-end coupon creation. A fresh Android scan is still needed to verify D1 coupon records and stake ledger.

## Goal and rules
Automatic virtual MAIN (1 leg), MEGA (3 legs), JACKPOT (1–20 legs; combined odds 2.80–3.00) after each daily Europe/Brussels scan. Stake €5 each. Probability strictly >65%, EV >=3%, fresh confirmed prematch bookmaker odds, immutable first confirmed odds, eligible European men's fixture today and kickoff in future. No duplicate match across generated coupons or active pending coupons. Never place real bets. Do not lower thresholds or bypass server validation.

## Why v2
PR #165 retries when D1 rejects a match as MATCH_NOT_ELIGIBLE. A race can also invalidate a prediction or its quote between browser selection and authoritative D1 write. v2 extends retry only for these exact server validation codes:
- MATCH_NOT_ELIGIBLE (match_id)
- PREDICTION_NOT_ELIGIBLE (prediction_id)
- ODDS_NOT_FRESH_OR_NOT_CONFIRMED (prediction_id)

The client maps the returned exact identifier to its candidate, excludes only that fixture, and rebuilds the same coupon type. Other errors remain fatal and visible. It does not weaken D1 rules.

## Current branch
`fix/auto-coupon-validation-retry-v2-20261217`
Commit: `0ebf2fbf050f27de6638737db87e005e61ade51c`
Changed file: `src/routes/_authenticated/mecze.tsx`

## Next steps
1. Add checkpoint and open PR.
2. Wait for CI; inspect tests, TypeScript, build, Wrangler dry-run.
3. Merge only on green CI.
4. Verify Cloudflare deployment and all D1 checks for the exact merge commit.
5. User opens app on Android and runs a fresh scan using locally stored API-Football key. Do not ask for or expose the key.
6. Verify MAIN, MEGA, JACKPOT records, leg counts, odds, €5 stakes and bankroll transactions from D1 / screenshots. If a coupon cannot qualify, show exact reason and do not fabricate one.

## API-Football key
It remains in browser localStorage on the user's phone. Never commit it, move it to server secrets, or use TinyFish.
