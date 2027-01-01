# CP-EUROPA-LAST-CONFIRMED-PREMATCH-ODDS — 2027-01-01

## Status

**Implementation merged and deployed to production.** This checkpoint covers the EUROPA last-confirmed-prematch-odds change only. It does not mark the entire Moneyball project complete.

- Pull request: #892 — https://github.com/damianwalus3-jpg/moneyball-global/pull/892
- Merge commit on `main`: `91e2516442335e53855e41f17714fe26017d2360`
- Production Worker: https://moneyball-global.damianwalus3.workers.dev
- Cloudflare Worker Version ID: `8679f453-a5a8-48df-9205-80808ca7104e`
- Deploy run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/53167905493
- Post-merge CI run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/53167905420

## Requirement implemented

EUROPA must not drop an otherwise eligible candidate merely because the bookmaker quote is older than six hours or was not refreshed near kickoff. It may use the last valid, confirmed pre-match observation already stored in the immutable odds-observation ledger.

A stored price is accepted only when the evidence is verifiable:
- The fixture is still scheduled in the future.
- The provider and named bookmaker are present; the market and selection are mapped exactly to the prediction.
- The quote is pre-match and not suspended.
- Capture, provider-poll and price timestamps are present, non-future and before kickoff; poll and price timestamps do not post-date capture.
- Untrusted/fair-market sources are excluded; OddsPapi raw-market mapping validation remains enforced.
- The observation is selected using the existing bookmaker-priority policy, with the newest stored observation within the relevant priority tier. Existing minimum-odds, calibrated-probability, +3% EV and +5% JACKPOT/TADZIA gates remain in force.

The scan, coupon preflight and authoritative coupon writer preserve and verify both identifiers: the provider's source-quote ID and the distinct immutable observation ID. The writer checks the stored row again, including price, provider, bookmaker, market, selection and timestamps. A race or failed history read is rejected; it never silently substitutes another quote.

Coupon-leg evidence records `LATEST_CONFIRMED_PREMATCH_IMMUTABLE`. The app labels the price as the **last confirmed pre-match price** and states that the bookmaker may since have changed or withdrawn it. It does not present it as a live offer.

If no valid pre-match observation exists, the system does not invent a price, EV, AKO or payout and does not create a financial coupon from missing evidence.

## Scope and unchanged controls

- EUROPA only. GLOBAL quote freshness and G3/G4/G6 policy are unchanged.
- No D1 schema migration was needed; the change reads the existing `provider_odds_observations` ledger and writes provenance into existing coupon evidence/snapshot fields.
- Existing coupon thresholds and bookmaker preference are unchanged.
- No bankroll transaction, stake or payout is created without a verified price.

## Verification

Post-merge CI run `53167905420` — SUCCESS:
- 155/155 test files passed.
- 1,835/1,835 tests passed.
- TypeScript check passed.
- Production application build passed.
- Cloudflare Cron Trigger/scheduled-handler validation passed.
- Wrangler Worker bindings dry-run passed.

Production deployment run `53167905493` — SUCCESS:
- Worker build passed.
- Cloudflare deployment completed.
- Published Worker Version ID: `8679f453-a5a8-48df-9205-80808ca7104e`.

Additional automatic production prematch G4 audit run `53167905516` — SUCCESS.

Migration jobs were skipped because this change did not add or alter D1 schema.

## Remaining production acceptance check

The code, CI and Worker deployment are verified. An authenticated, user-specific Android EUROPA scan followed by coupon-history read-back was **not** performed by this deployment workflow. The deploy log also included a `D1_READ_ERROR / D1 unavailable` diagnostic from the auxiliary API-Football cooldown handler invocation; that is not proof that the authenticated scan/writer succeeded. Treat the final user-account acceptance as pending until a manual EUROPA scan confirms:
1. the candidate is selected from an older valid stored pre-match observation without waiting for a fresh poll;
2. the resulting coupon shows the recorded price, bookmaker, source and historical timestamp;
3. the coupon is saved and read back with the same observation/source IDs;
4. a fixture with no valid observation remains blocked without fabricated price or payout.

Do not increase project completion percentages on the basis of this change alone.
