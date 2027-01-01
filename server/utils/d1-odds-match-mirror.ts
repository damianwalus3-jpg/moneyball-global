import type { D1DatabaseBinding } from "./d1-auth";
import { runD1StatementBatches } from "./d1-write-batches";
import {
  classifyD1ApiFootballCooldownReadError,
  getSafeD1ApiFootballCooldownErrorDetail,
} from "./d1-api-football-circuit-breaker";

export interface D1OddsMirrorMatch {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  competition: string | null;
  country: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  kickoff_date: string;
  status: string;
}

interface OddsShardOwner {
  id: string;
  email: string;
  password_hash: string;
  password_salt: string;
  created_at: string;
  updated_at: string;
  disabled: number;
}

const OWNER_COLUMNS = [
  "id", "email", "password_hash", "password_salt", "created_at", "updated_at", "disabled",
] as const;
const OWNER_SELECT = OWNER_COLUMNS.join(",");
const OWNER_INSERT = "INSERT OR IGNORE INTO app_users (" + OWNER_SELECT + ") VALUES (" +
  OWNER_COLUMNS.map(() => "?").join(",") + ")";
const VERIFIED_ODDS_OWNERS = new WeakMap<D1DatabaseBinding, Set<string>>();

const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Prefer the deepest D1 batch error over wrapper prefixes so the UI gets the real cause. */
function safeOddsMirrorErrorDetail(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const nativeErrors = [...raw.matchAll(/(?:^|;\\s*)error=([^;]+)/gi)];
  const deepest = nativeErrors.at(-1)?.[1]?.trim();
  if (deepest) {
    return getSafeD1ApiFootballCooldownErrorDetail(new Error(deepest)) ||
      getSafeD1ApiFootballCooldownErrorDetail(error);
  }
  return getSafeD1ApiFootballCooldownErrorDetail(error);
}

/**
 * Retry only explicit D1 overloads. All operations passed here are reads or
 * idempotent INSERT OR IGNORE / ON CONFLICT upserts; never wrap financial writes.
 */
async function withOddsMirrorOverloadRetry<T>(
  operation: () => Promise<T>,
  operationName: string,
): Promise<T> {
  const delays = [150, 350] as const;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (
        classifyD1ApiFootballCooldownReadError(error) !== "D1_OVERLOADED" ||
        attempt >= delays.length
      ) {
        const detail = safeOddsMirrorErrorDetail(error) || "UNKNOWN_D1_ERROR";
        throw new Error(
          "D1_ODDS_MIRROR_OPERATION_FAILED; operation=" + operationName +
          "; attempts=" + (attempt + 1) + "; diagnostic=" +
          classifyD1ApiFootballCooldownReadError(error) + "; detail=" + detail,
        );
      }
      await pause(delays[attempt] ?? 350);
    }
  }
}

/**
 * Every shard has its own app_users FK targets. The main database is the
 * authority for the authenticated owner; ensure the exact owner row exists
 * in ODDS before inserting a match that references it.
 */
async function ensureOddsShardOwner(
  mainDb: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
): Promise<void> {
  const cachedOwners = VERIFIED_ODDS_OWNERS.get(oddsDb);
  if (cachedOwners?.has(ownerId)) return;

  const existing = await withOddsMirrorOverloadRetry(
    () => oddsDb.prepare("SELECT id FROM app_users WHERE id=? LIMIT 1")
      .bind(ownerId).first<{ id: string }>(),
    "read_odds_owner",
  );
  if (existing?.id === ownerId) {
    const verifiedOwners = cachedOwners ?? new Set<string>();
    verifiedOwners.add(ownerId);
    VERIFIED_ODDS_OWNERS.set(oddsDb, verifiedOwners);
    return;
  }

  const owner = await withOddsMirrorOverloadRetry(
    () => mainDb.prepare(
      "SELECT " + OWNER_SELECT + " FROM app_users WHERE id=? LIMIT 1",
    ).bind(ownerId).first<OddsShardOwner>(),
    "read_main_owner",
  );
  if (!owner || owner.id !== ownerId) {
    throw new Error("D1_ODDS_OWNER_MIRROR_FAILED; reason=OWNER_NOT_FOUND_IN_MAIN");
  }

  const values = OWNER_COLUMNS.map((column) => owner[column]);
  await withOddsMirrorOverloadRetry(async () => {
    const result = await oddsDb.prepare(OWNER_INSERT).bind(...values).run();
    if (result.success !== true) {
      throw new Error("D1_ODDS_OWNER_INSERT_FAILED; " + String(result.error ?? "UNKNOWN"));
    }
    return result;
  }, "insert_odds_owner");

  const verified = await withOddsMirrorOverloadRetry(
    () => oddsDb.prepare("SELECT id FROM app_users WHERE id=? LIMIT 1")
      .bind(ownerId).first<{ id: string }>(),
    "verify_odds_owner",
  );
  if (verified?.id !== ownerId) {
    throw new Error("D1_ODDS_OWNER_MIRROR_FAILED; reason=OWNER_NOT_PRESENT_AFTER_INSERT");
  }
  const verifiedOwners = VERIFIED_ODDS_OWNERS.get(oddsDb) ?? new Set<string>();
  verifiedOwners.add(ownerId);
  VERIFIED_ODDS_OWNERS.set(oddsDb, verifiedOwners);
}

function validateMirrorMatches(matches: D1OddsMirrorMatch[]): void {
  const ownerIds = new Set(matches.map((match) => String(match?.owner_id ?? "").trim()));
  if (ownerIds.size > 1) {
    throw new Error("D1_ODDS_MATCH_MIRROR_INVALID_INPUT; reason=MULTIPLE_OWNERS");
  }
  for (const [index, match] of matches.entries()) {
    const required: Array<keyof D1OddsMirrorMatch> = [
      "id", "owner_id", "external_id", "source", "country", "gender",
      "home_team", "away_team", "kickoff_at", "kickoff_date", "status",
    ];
    const missing = required.find((key) =>
      typeof match?.[key] !== "string" || !String(match[key]).trim(),
    );
    if (missing) {
      throw new Error(
        "D1_ODDS_MATCH_MIRROR_INVALID_INPUT; row=" + index + "; missing=" + missing,
      );
    }
    if (match.competition !== null && typeof match.competition !== "string") {
      throw new Error("D1_ODDS_MATCH_MIRROR_INVALID_INPUT; row=" + index + "; invalid=competition");
    }
    const kickoff = Date.parse(match.kickoff_at);
    if (!Number.isFinite(kickoff)) {
      throw new Error("D1_ODDS_MATCH_MIRROR_INVALID_INPUT; row=" + index + "; invalid=kickoff_at");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(match.kickoff_date)) {
      throw new Error("D1_ODDS_MATCH_MIRROR_INVALID_INPUT; row=" + index + "; invalid=kickoff_date");
    }
  }
}

/**
 * The ODDS database has its own matches table and provider_odds.match_id FK.
 * Newly scanned fixtures are mirrored before any quote insert. Owner FK
 * dependencies are copied from main first; upserts are idempotent and owner-scoped.
 */
export async function mirrorD1MatchesToOdds(
  mainDb: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  matches: D1OddsMirrorMatch[],
  now = new Date().toISOString(),
): Promise<number> {
  if (!matches.length) return 0;
  validateMirrorMatches(matches);
  const ownerId = matches[0]!.owner_id;
  await ensureOddsShardOwner(mainDb, oddsDb, ownerId);

  const columns = [
    "id", "owner_id", "scan_run_id", "external_id", "source", "competition",
    "country", "gender", "home_team", "away_team", "kickoff_at", "status",
    "created_at", "updated_at", "league", "kickoff_date",
  ];
  const sql = "INSERT INTO matches (" + columns.join(",") + ") VALUES (" +
    columns.map(() => "?").join(",") + ") ON CONFLICT(id) DO UPDATE SET " +
    "external_id=excluded.external_id, source=excluded.source, " +
    "competition=excluded.competition, country=excluded.country, gender=excluded.gender, " +
    "home_team=excluded.home_team, away_team=excluded.away_team, " +
    "kickoff_at=excluded.kickoff_at, status=excluded.status, " +
    "updated_at=excluded.updated_at, league=excluded.league, kickoff_date=excluded.kickoff_date " +
    "WHERE matches.owner_id=excluded.owner_id AND (" +
    "matches.external_id IS NOT excluded.external_id OR matches.source IS NOT excluded.source OR " +
    "matches.competition IS NOT excluded.competition OR matches.country IS NOT excluded.country OR " +
    "matches.gender IS NOT excluded.gender OR matches.home_team IS NOT excluded.home_team OR " +
    "matches.away_team IS NOT excluded.away_team OR matches.kickoff_at IS NOT excluded.kickoff_at OR " +
    "matches.status IS NOT excluded.status OR matches.league IS NOT excluded.league OR " +
    "matches.kickoff_date IS NOT excluded.kickoff_date)";

  const statements = matches.map((match) => oddsDb.prepare(sql).bind(
    match.id,
    match.owner_id,
    null,
    match.external_id,
    match.source,
    match.competition,
    match.country,
    match.gender,
    match.home_team,
    match.away_team,
    match.kickoff_at,
    match.status,
    now,
    now,
    match.competition,
    match.kickoff_date,
  ));

  try {
    await withOddsMirrorOverloadRetry(
      () => runD1StatementBatches(oddsDb, statements, {
        batchSize: 20,
        pauseMs: 150,
        operationName: "odds_scan_match_mirror",
      }),
      "mirror_odds_matches",
    );
  } catch (error) {
    const detail = getSafeD1ApiFootballCooldownErrorDetail(error) || "UNKNOWN_D1_ERROR";
    const diagnostic = classifyD1ApiFootballCooldownReadError(error);
    throw new Error(
      "D1_ODDS_MATCH_MIRROR_FAILED; matches=" + matches.length +
      "; owner_dependency=verified; diagnostic=" + diagnostic +
      "; detail=" + detail,
    );
  }

  return matches.length;
}
