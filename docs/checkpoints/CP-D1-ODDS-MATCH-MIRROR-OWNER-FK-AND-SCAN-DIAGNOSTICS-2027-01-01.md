# CP — D1 ODDS match mirror owner dependency and diagnostics — 2027-01-01

## User evidence

At 20:38 Europe/Brussels the user attempted a manual EUROPA scan. The Android UI showed:

```
GLOBAL_HISTORY_SCOPE_FIX_2026-12-23_R4 |
EUROPE_MIRROR_SCAN_MATCHES_TO_ODDS |
Nie udało się zsynchronizować meczów z bazą kursów D1. |
[SCAN_FAILED] [cf_ray=a733fb213a8cfc09-BRU]
```

The failure occurs after main-D1 fixture persistence and before provider-odds import, prediction generation and coupon creation. This explains why history can be enabled in the UI while the scan still stops before history/model/coupon stages finish.

## Source-level findings

1. `server/routes/api/d1/scan/run.post.ts` saves fixtures in the main D1 and then calls `mirrorD1MatchesToOdds(oddsDb, matches)` before any odds insert. The same stage is used by EUROPA and GLOBAL.
2. The ODDS shard has its own `matches` table with `owner_id TEXT NOT NULL REFERENCES app_users(id)` (initial schema). A fresh authenticated owner can exist in main D1 but be absent from the separate ODDS shard unless the owner row is mirrored there.
3. The old `mirrorD1MatchesToOdds` function did not verify or create the owner dependency before inserting matches.
4. Worse, it caught every error and replaced it with a single generic Polish message. The scan endpoint therefore could not expose whether D1 reported a missing FK owner, SQL constraint, overload or another problem. The original Cloudflare request's logs were not available through the connected tools, so the exact historical D1 exception for ray `a733fb213a8cfc09-BRU` cannot be retroactively proven.
5. The old mirror executed batches of 40 writes with 75 ms spacing and did not retry an explicit D1 overload, even though its match writes are idempotent upserts.

## Fix in this branch

- `mirrorD1MatchesToOdds` now receives the authoritative main D1 plus the target ODDS D1.
- Before any match insert, it checks that the authenticated owner exists in ODDS. If absent, it copies only that exact owner's existing app_users row from main using `INSERT OR IGNORE`, then verifies the owner ID is present. It never trusts a browser-supplied owner ID.
- Successfully verified owners are cached per ODDS binding for the Worker isolate to avoid repeated app_users reads when importing several historical fixtures.
- Match input is validated before binding (owner consistency, required fixture fields, ISO kickoff and date shape).
- Match writes remain owner-scoped, idempotent `ON CONFLICT(id) DO UPDATE` writes; batch size is reduced from 40 to 20 with a 150 ms pause.
- Only a classified D1 overload (7429/overloaded) receives at most two retries at 150/350 ms. Unknown transport failures, constraint errors and all financial writes are never replayed.
- The generic catch now preserves the safe, redacted D1 batch diagnostic, including operation, attempt count, statement/batch offset and D1 error category.
- The scan error marker is updated to `D1_SCAN_ODDS_SHARD_OWNER_SYNC_2027-01-01_R1` so new Android output can be distinguished from the old December marker.
- All shared mirror call sites pass the authoritative main DB: EUROPA/GLOBAL manual scan, CSV historical import, OddsPapi history, API-Football history, OddsRelay history, FootyNomad scheduler, and EUROPA/GLOBAL PropLine schedulers.

## Safety and scope

- No odds, bookmaker quote, model probability, history row, match result, coupon, bankroll transaction or user record is deleted or overwritten.
- Owner copy is additive and idempotent. It copies only an existing owner record from main, preserving ID and credentials hash exactly as the other D1-shard owner dependency path does.
- No production cutover flag is changed; Supabase remains intact as rollback.
- GLOBAL eligibility and coupon-generation policy are unchanged; only the common ODDS-shard owner dependency/transport path is repaired.
- API-Football key remains local to the user's browser; never expose or request it.

## Verification to record

- Exact PR CI must pass unit tests, TypeScript, app build, Cron validation and Wrangler dry-run.
- Production Cloudflare Worker deploy must succeed.
- The user must run one authenticated manual EUROPA scan. Confirm that the D1 mirror stage passes and the scan proceeds to history, quote lookup and prediction generation.
- If it still fails, the new response must include a redacted diagnostic such as `D1_ODDS_OWNER_MIRROR_FAILED`, `D1_ODDS_MATCH_MIRROR_INVALID_INPUT`, `D1_OVERLOADED`, or a `D1_BATCH_*` failure detail. Use that exact detail to fix the remaining row/query; do not broaden retries to unknown errors.
- User-specific coupon acceptance is separate: saved coupon ID and exact legs must still be read back from authenticated D1.
- Do not claim whole-project completion or change its percentage from this isolated mirror repair alone.
