# EUROPA scan — bound optional API-Football history enrichment (2027-01-02)

## Problem

The authenticated EUROPA scan prepared optional API-Football team history synchronously before odds pagination and before the D1 model run. The browser implementation allowed up to 200 sequential history requests in one invocation. Each provider request could wait up to 25 seconds and be retried once, and the batch had no elapsed-time budget. This made a mobile scan appear stuck on "Analizuję…" for several minutes when many teams had incomplete cached history or fallback seasons were queried.

The user's screenshot confirms the UI was still displaying the pending mutation state after approximately six minutes. No authenticated runtime log for that exact scan was available, so the code path is a confirmed long-running risk, not proof of which individual request was slow.

## Change prepared

Branch: `fix/europa-history-scan-time-budget-20270102`

- Cap the optional EUROPA history request budget at 60 calls per user-triggered scan (previous hard cap: 200), while continuing to reserve provider capacity for odds pages.
- Add a 45-second elapsed-time budget to the EUROPA history-enrichment batch.
- Use a 12-second timeout per EUROPA history provider request (one existing transient retry remains). Other API-Football consumers and GLOBAL history keep the default 25-second timeout and existing behavior.
- When the time budget is reached, stop starting new history requests. Per-team progress is persisted in the existing browser cache; teams below the evidence requirement remain pending and can be continued on a later explicit scan.
- Keep the 10/10 team-history and 55% model-coverage gates unchanged. Partial history does not qualify a fixture or create a coupon.
- Update unit tests for the bounded request budget and 45-second time-budget boundary.

## Boundaries preserved

No D1/production data, credentials, API plan, scan scope, model, odds rules, probability/EV thresholds, coupon policy, stakes, settlements or bankroll were changed. No deployment or production scan was triggered.

## Verification

- Code and test files were committed to the maintenance branch.
- Full Moneyball CI, TypeScript, unit tests and Worker build are pending the pull-request workflow.
- This is a cap on the optional history-enrichment phase, not a claim that the entire fixture/odds/Worker scan always completes in 45 seconds. Odds pagination and D1 model execution still run after history preparation.
- No whole-product completion percentage is recalculated.
