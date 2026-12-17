# D1 migration status — 2026-12-17 (continuation)

## Verified data milestones
- Core operational D1 dataset: VERIFIED. Run 50153998296 passed all 80 source table/count groups, exact source IDs, owner scoping and foreign-key verification; durable core marker saved.
- Predictions shard A: VERIFIED. Run 50156258684 passed 127 source-key groups, owner UUID checks and zero foreign-key violations; durable A marker saved.
- Predictions shard B: VERIFIED independently after discovering that the legacy completion marker had caused its import phase to skip verification. PR #200 added `verify_predictions_b`; run 50160453163 exported source B read-only, verified all 127 source-key groups and owner IDs, checked zero FK violations, then saved the B marker. B is verified, not re-imported.
- Provider odds dependencies: marker already `complete`; they are not re-imported during subsequent odds batches.
- Provider odds source total: 219,022 records. Batches are serialized by concurrency group `moneyball-d1-free-shard-import`, each in 20,000-row UUID order, with exact source IDs and owner checks, FK validation and cursor save only after successful verification.
  - Run 50161494237 (provider odds run 55): 40,000 -> 60,000; SUCCESS; 80 source-ID groups passed; zero FK violations; cursor advanced.
  - Run 50161507737 (provider odds run 56): 60,000 -> 80,000; SUCCESS; 80 source-ID groups passed; zero FK violations; cursor advanced.
  - Run 50162679610 (provider odds run 57): 80,000 -> 100,000; SUCCESS; 80 source-ID groups passed; zero FK violations; cursor advanced.
  - Next trigger commit: 60298acb352f3a20f806e09e10ec4f86a86e7535, branch `ops/d1-migration-provider-odds`; workflow run 50164858996 was queued at checkpoint time. It must resume from the durable 100,000 cursor.
- No Supabase source records were modified. No source rows have been deleted. Supabase remains active as rollback/source.

## Application cutover — Tracker
- Added owner-scoped Cloudflare D1 endpoints under `server/routes/api/d1/tracker/` for category registry, category/source summary, JACKPOT, unclassified queue, source classification, audit listing and audit restore.
- Preserved PAPER protection: coupon classification to PAPER is rejected when bankroll transactions exist.
- Classification is owner-scoped, bounded to 100 IDs, rejects duplicate IDs, and batches source updates with append-only audit entries. Retry handling is idempotent for rows already assigned the requested class.
- Updated `src/lib/d1-api.ts`, `src/lib/queries.ts`, `src/routes/_authenticated/tracker.tsx` to use D1 for Tracker category registry, category/source summary, JACKPOT, unclassified items, source classification and recent audit.
- Updated `src/lib/backup.ts` to use D1 for Tracker audit backup/restore. This last backup.ts change still needs its own latest CI confirmation.
- Commit e9a3cee0642d51cf3883f4d98d1ebfc71e9e6394 had Moneyball CI SUCCESS and Cloudflare Worker deploy SUCCESS (run 50164719447 and 50164719411). That deploy contains the Tracker D1 route/UI cutover through that commit.
- CI failures from earlier intermediate commits were strict TypeScript errors; fixed in later commits. Do not treat those intermediate failures as final.

## Still incomplete — do not retire Supabase
- Central `src/lib/db.ts` still has legacy Supabase reads/RPCs for dashboard summaries, selected picks, coupon-finance summary, history/prediction pagination, match pages, and generic table writes/upserts/deletes, plus some backup restore flows.
- Dashboard, selected-pick and finance summaries need D1 endpoints preserving the current geographic Europe / men's senior / source-specific scope and Brussels date rules.
- Remaining tracker view dependencies on dashboard summary, selected picks, coupon-finance summary and latest scan are not all cut over yet; latest scan already has a D1 helper but the page query must be confirmed.
- D1 auth one-time setup, owner isolation, Android smoke test and rollback verification remain before any Supabase decommission.
- Separate Vercel commit status previously showed deployment rate limited for 24 hours; this does not block Cloudflare Worker deployment or the D1 import workflow.

## Guardrails
- Keep the established Moneyball rules unchanged: probability acceptance strictly above 65%, EV minimum +3%, virtual €5 stake, no live-money bets, Europe-only scope and today's fixtures only, refresh every 15 minutes.
- Preserve distinct provider responsibilities: API-Football, ESPN and FootyNomad. Do not change their API keys or responsibilities.
- Do not expose secrets or ask the user to paste keys into chat.
- Never run two D1 import/write phases concurrently. Do not delete/replace Supabase data or turn off Supabase until all shards, app paths, auth, Android smoke tests and rollback are verified.
