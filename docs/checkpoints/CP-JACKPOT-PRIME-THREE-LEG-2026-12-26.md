# JACKPOT PRIME — three-leg redesign (2026-12-26)

## Decision
Replace the variable-leg JACKPOT selection strategy with JACKPOT PRIME: exactly three distinct fixtures. Each leg must have calibrated effective probability >=80%, fresh confirmed prematch odds, and server-enforced EV >=+5%. Combined odds remain 2.80–3.00 (target 2.90). The fixed virtual stake remains €5.

## Changes
- Raise `JACKPOT_MIN_LEG_PROBABILITY` from 75% to 80%; server rechecks the calibrated effective probability.
- Candidate builder only accepts exactly three legs; requests for any other count fail closed.
- The automatic retry path no longer adds a fourth or later fixture when fresh AKO is below 2.80. It skips JACKPOT for that scan instead.
- Server write route rejects every JACKPOT coupon batch whose coupon does not contain exactly three legs.
- Keep fresh quote, immutable evidence, EV, no-duplicate, scope separation and virtual-stake safeguards.
- Update README and regression tests.
- Legacy variable-leg settlement helpers and historical coupon records remain readable; this change does not rewrite existing coupons or settlements.

## Important interpretation
An 80% per-leg threshold is a stricter candidate filter, not proof that the model is calibrated or that hit rate will improve. For three independent 80% events the illustrative combined probability is 51.2%; actual dependencies and model calibration can change this. The 2.80–3.00 AKO band and EV gates may mean that no JACKPOT is generated on some days. That is intentional: never weaken the model or add weak legs merely to force a coupon.

## Verification required
- Run full Moneyball CI, TypeScript, build and regression suite.
- Verify post-merge Cloudflare deployment.
- Authenticated Android scan must verify a real three-leg JACKPOT PRIME, exact live quote snapshots, effective P >=80%, EV >=+5% per leg, AKO 2.80–3.00 and €5 virtual ledger entry.
- Compare PRIME against the previous JACKPOT chronologically using only settled, independently verified coupons. Do not claim improved hit rate until sufficient evidence exists.
- GLOBAL writes remain disabled until independent G3/G4/G6 gates pass. EUROPA behavior is changed only for JACKPOT selection rules; no GLOBAL gate is bypassed.
