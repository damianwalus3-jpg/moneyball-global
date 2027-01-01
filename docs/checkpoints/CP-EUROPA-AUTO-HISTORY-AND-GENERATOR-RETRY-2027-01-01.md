# CP — EUROPA automatic verified-history enrichment and coupon re-evaluation — 2027-01-01

## User evidence reviewed

The latest Android screenshots (20:07–20:08 Europe/Brussels) show:
- 39 fixtures discovered; 2/39 still pre-match.
- 1 model-approved type, 27 market rejections.
- 1 history-ready / 1 history-blocked fixture among the pre-match candidates, with examples Loughgall 8/10 and Queen's University 8/10.
- Candidate funnel: 634 forecasts in scope; 3 inactive models; 110 status/decision rejections; 401 P<=65/no-P; 24 below 10/10 history; 92 not scheduled today; zero invalid markets, zero duplicates; 1 candidate before odds/EV.
- Bookmaker quote counts in the displayed market funnel: Bwin 0, Belgian alternatives 26, other 2.
This is a low eligible-fixture supply day (only two fixtures still pre-match), not evidence that 39 matches are all coupon candidates.

## Confirmed end-to-end behavior in source

- EUROPA browser scanning is deliberately manual-only: no new scan is started merely by opening or refreshing the Matches page.
- A manual scan checks D1 preflight first; then prepares fixtures/odds and optionally team history on the device; saves the full provider payload and cursor to IndexedDB; imports large history batches in chunks <=250; then invokes the expensive Worker prediction scan.
- The server merges owner-verified D1 results with the shared European season archive, computes team form, then runs the production Poisson prediction engine. `summarizeTeamForm` defaults to ten recent games and provides `last5`, `last10` and the exact `recent_matches` model inputs.
- Team eligibility still requires ten distinct verified prior results for EACH team and >=55% model coverage. Model candidate P remains >65%.
- EUROPA quote selection reads the latest confirmed immutable pre-kickoff observation for the exact fixture/provider/bookmaker/market/selection; no six-hour freshness age cap. The existing bookmaker preference order remains. The authoritative writer rechecks observation ID and source quote ID, price, provider, bookmaker, market, selection, timestamps, prematch phase and suspension state.
- The generator already has two separate outcomes: financial coupons only if exact verified prematch price and unchanged EV/odds/type gates pass; otherwise it can write a PAPER outcome-tracked coupon under the existing MAIN/MEGA/JACKPOT/TADZIA categories, with no price, EV, stake, AKO, return or bankroll entry. PAPER tickets are settled only on verified match results.

## Root causes corrected in this branch

1. **The EUROPA history option was off by default.** The Matches page used `useState(false)` and described history top-up as optional/default-off. A normal scan therefore used only D1/shared-archive/local-cache history and left teams such as Loughgall and Queen's University at 8/10. The existing browser importer already provides bounded, quota-aware, cache-aware recovery: up to 99 recent fixtures per team, season continuation from the 2024 season label when filtered results remain below ten, with strict European senior-men result validation and API quota/odds reserve.
   - A shared policy constant now sets `EUROPEAN_HISTORY_ENRICHMENT_ENABLED_BY_DEFAULT = true`.
   - The EU matches page initializes the top-up checkbox from that policy.
   - Updated copy explains that verified D1/local cache is reused first, only missing/incomplete samples cause provider calls, and all 10/10 + 55% gates remain in force.
   - Users may still explicitly uncheck it; the scan remains manual-only, provider quota guarded, paced and idempotent.
2. **Old same-day generator fingerprints could suppress recovery after a code-only fix.** The EUROPA generator revision is now bumped to `EUROPA_AUTO_HISTORY_AND_EXACT_QUOTE_RETRY_V3_2027-01-01`, so a prior same-day report/source fingerprint from the old quote-candidate logic will not block a re-evaluation under the current app bundle.

## Changes in this branch

- `src/lib/european-history-policy.ts`: exported `EUROPEAN_HISTORY_ENRICHMENT_ENABLED_BY_DEFAULT = true`.
- `src/lib/european-history-policy.test.ts`: regression test asserts the default remains enabled.
- `src/routes/_authenticated/mecze.tsx`:
  - EUROPA history option defaults on.
  - Existing manual-only scan trigger and local browser API key handling are unchanged.
  - Existing quota, cursor, D1 preflight, IndexedDB staging and chunked history upload are unchanged.
  - New EUROPA generator fingerprint revision invalidates stale same-day attempts after the previously merged #897 exact NO_FRESH_QUOTE fix.
  - User-facing explanation updated to clarify history/cache/API behavior and the unchanged 10/10 + 55% requirements.

## Important limits / no unsafe shortcuts

- This does not guarantee every fixture has ten available prior results. A genuinely new/promoted club or a side with insufficient allowed history remains blocked.
- It does not create a bookmaker quote when none exists.
- It does not claim that a PAPER outcome ticket is a cash wager; those records have no stake or payout and never touch bankroll.
- No P, history, coverage, calibration, odds floor, EV, coupon composition or fixture-uniqueness threshold was lowered.
- GLOBAL/G3/G4/G6 behavior is not changed.
- No existing coupons, stored odds snapshots, predictions, match results, bankroll rows or settlements are rewritten.

## Verification required

- PR CI must pass unit tests, Deno, TypeScript, app build, Cron validation and Wrangler dry-run.
- Production Cloudflare Worker deploy must succeed.
- After deployment, the user must refresh the direct production Worker origin and perform one manual EUROPA scan. Confirm:
  1. checkbox is enabled by default;
  2. history summary shows teams requested/cache hits/pending and examples of short samples;
  3. the previously blocked 8/10 teams are re-evaluated, and only upgraded when ten real distinct results were imported;
  4. the 2/39 pre-match fixture supply is reflected correctly, without counting started/finished matches;
  5. coupon report shows candidate, per-type price/EV decisions and write rejection codes;
  6. any created financial coupon has a saved ID and exact bookmaker/market/selection/observation snapshot; any no-price PAPER coupon has null odds/stake/return and no bankroll movement;
  7. coupon IDs and legs are read back from authenticated D1 / Coupons page.
- No authenticated Android account read-back has been performed by CI; do not claim a user coupon exists until the user's live report and ticket are visible.

## Project completion percentage

Do not change the whole-project completion percentage based only on this EUROPA fix. The checked-in `docs/PROJECT_STATE.md` percentage found in the repository is a Stage 3 engineering-readiness metric (71.67% / 72% rounded) for the separate GLOBAL G3/G4/G6 workstream, not a defensible total completion percentage for the full Moneyball product. A whole-product score needs a current, explicit, weighted acceptance ledger across EUROPA, GLOBAL, auth, finance, results, Android E2E and operations; none is recorded authoritatively in the current project-state header.
