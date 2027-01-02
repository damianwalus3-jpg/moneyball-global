# CP — G4 sanitized remote D1 read diagnostics — 2027-01-02

## Baseline
- Repository: `damianwalus3-jpg/moneyball-global`
- Base: `main` at `354e8f0b635669523ebd2dd4af1ec30e49f6268f`
- Latest production G4 workflow: `53292956403` on the exact base SHA; workflow failed in the remote ODDS D1 read step.
- The failed step did not preserve a report artifact, so the exact provider/CLI error category was unavailable.
- The query remains read-only SELECT; no production writes were run.

## Scope
- Add `scripts/d1/run-g4-prematch-d1-read.py` to execute the existing read-only Wrangler D1 query.
- On failure, classify only broad error category and write a sanitized report; never persist raw stderr, token values, account identifiers or quote payloads.
- Preserve non-zero exit status for all failures; diagnostic availability is not a business-gate PASS.
- Reject non-SELECT SQL before invoking Wrangler.
- Add regression tests for permission classification/redaction, unknown failures, read-only guard and successful output.
- Update the G4 workflow to run tests before the remote read and upload the failure report using the existing report artifact path.

## Safety
- No production data was changed.
- No secrets or environment-variable values were read, printed, or modified by this work.
- No odds freshness, validation, G4, EV, probability, stake, coupon or settlement rules were changed.
- No paid resources, API keys, real-money bets or production deployments were created or triggered by this change.

## Verification
- GitHub PR CI and G4 workflow validation are pending for the branch head.
- A successful workflow run alone does not mean G4 business PASS.
- Production ODDS D1 read remains unverified until a subsequent authorized read-only audit succeeds.

## Commit
- Branch: `fix/g4-sanitized-d1-read-diagnostics-20270102`
- Final PR head after adding safe pull-request validation: `97d6b0327b873c6559b3878fb8e98c52636b43cc`.\n- PR #925 is open. The G4 workflow now runs regression tests on pull requests while explicitly skipping all production D1 reads and production audit steps on pull_request events. Exact-SHA CI is pending; Vercel status remains a deployment-rate-limit failure.
