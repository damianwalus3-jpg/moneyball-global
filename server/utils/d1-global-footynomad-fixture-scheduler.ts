import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { runD1StatementBatches } from "./d1-write-batches";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "./d1-odds-match-mirror";
import {
  sameFixtureCompetitionScope,
  teamNamesMatch,
} from "./api-football-team-matching";
import {
  fetchGlobalFootyNomadWindow,
  getGlobalFootyNomadWindow,
  GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS,
  type GlobalFootyNomadFixture,
} from "./d1-global-footynomad-fixtures";
import { brusselsInputToISO, brusselsDayKey } from "../../src/lib/time";

export const GLOBAL_FOOTYNOMAD_FIXTURE_REFRESH_EVERY_HOURS = 2;
export const GLOBAL_FOOTYNOMAD_FIXTURE_REFRESH_MINUTE_UTC = 30;
const STATE_PREFIX = "global_footynomad_fixture_scheduler_v1:";
const MAX_FIXTURES_PER_WINDOW = 1200;
const MATCH_KICKOFF_TOLERANCE_MS = 4 * 60 * 60 * 1000;

export interface GlobalFootyNomadStoredMatch extends D1OddsMirrorMatch {
  gender: string;
  kickoff_date: string;
  status: string;
}

export function getGlobalFootyNomadFixtureStateDataset(ownerId: string): string {
  return STATE_PREFIX + String(ownerId ?? "").trim();
}

/** The half-hour Worker schedule performs the seven-page fixture refresh only every two UTC hours. */
export function isGlobalFootyNomadFixtureRefreshSlot(scheduledTime: number): boolean {
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime <= 0) return false;
  const date = new Date(scheduledTime);
  return date.getUTCMinutes() === GLOBAL_FOOTYNOMAD_FIXTURE_REFRESH_MINUTE_UTC &&
    date.getUTCHours() % GLOBAL_FOOTYNOMAD_FIXTURE_REFRESH_EVERY_HOURS === 0;
}

function safeStoredState(value: unknown): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(String(value ?? ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function terminalMatchStatus(value: unknown): boolean {
  return ["finished", "ft", "aet", "pen", "live", "inplay", "1h", "2h", "ht"]
    .includes(String(value ?? "").trim().toLowerCase());
}

function sameValue(left: unknown, right: unknown): boolean {
  return String(left ?? "") === String(right ?? "");
}

function fixtureMatchesExisting(
  fixture: GlobalFootyNomadFixture,
  existing: GlobalFootyNomadStoredMatch,
): boolean {
  if (!sameFixtureCompetitionScope(existing, fixture.country, fixture.competition)) return false;
  if (!teamNamesMatch(existing.home_team, fixture.home_team) ||
      !teamNamesMatch(existing.away_team, fixture.away_team)) return false;
  const left = Date.parse(existing.kickoff_at);
  const right = Date.parse(fixture.kickoff_at);
  return Number.isFinite(left) && Number.isFinite(right) &&
    Math.abs(left - right) <= MATCH_KICKOFF_TOLERANCE_MS;
}

async function saveSchedulerState(
  db: D1DatabaseBinding,
  ownerId: string,
  state: Record<string, unknown>,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const status = String(state["status"] ?? "unknown").slice(0, 40);
  const payload = {
    status,
    slot: Number.isSafeInteger(state["slot"]) ? Number(state["slot"]) : null,
    window_day_start: String(state["window_day_start"] ?? "").slice(0, 10) || null,
    window_day_end_exclusive: String(state["window_day_end_exclusive"] ?? "").slice(0, 10) || null,
    pages_requested: Math.max(0, Math.min(7, Number(state["pages_requested"] ?? 0))),
    pages_succeeded: Math.max(0, Math.min(7, Number(state["pages_succeeded"] ?? 0))),
    pages_failed: Math.max(0, Math.min(7, Number(state["pages_failed"] ?? 0))),
    failed_dates: Array.isArray(state["failed_dates"])
      ? state["failed_dates"].map(value => String(value).slice(0, 10)).slice(0, 7)
      : [],
    fixtures_seen: Math.max(0, Math.min(MAX_FIXTURES_PER_WINDOW, Number(state["fixtures_seen"] ?? 0))),
    fixtures_inserted: Math.max(0, Math.min(MAX_FIXTURES_PER_WINDOW, Number(state["fixtures_inserted"] ?? 0))),
    fixtures_updated: Math.max(0, Math.min(MAX_FIXTURES_PER_WINDOW, Number(state["fixtures_updated"] ?? 0))),
    fixtures_reused: Math.max(0, Math.min(MAX_FIXTURES_PER_WINDOW, Number(state["fixtures_reused"] ?? 0))),
    ambiguous_fixtures: Math.max(0, Math.min(MAX_FIXTURES_PER_WINDOW, Number(state["ambiguous_fixtures"] ?? 0))),
    odds_matches_mirrored: Math.max(0, Math.min(MAX_FIXTURES_PER_WINDOW, Number(state["odds_matches_mirrored"] ?? 0))),
    error: String(state["error"] ?? "").slice(0, 120) || null,
    updated_at: updatedAt,
  };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
      "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    getGlobalFootyNomadFixtureStateDataset(ownerId),
    JSON.stringify(payload),
    payload.fixtures_inserted + payload.fixtures_updated,
    payload.fixtures_seen,
    status,
    updatedAt,
  ).run();
  if (result.success !== true) throw new Error("GLOBAL_FOOTYNOMAD_STATE_WRITE_FAILED");
}

function toD1OddsMatch(match: GlobalFootyNomadStoredMatch): D1OddsMirrorMatch {
  return {
    id: match.id,
    owner_id: match.owner_id,
    external_id: match.external_id,
    source: match.source,
    competition: match.competition,
    country: match.country,
    gender: match.gender,
    home_team: match.home_team,
    away_team: match.away_team,
    kickoff_at: match.kickoff_at,
    kickoff_date: match.kickoff_date,
    status: match.status,
  };
}

/**
 * Refresh the upcoming seven-day non-European GLOBAL fixture cache independently
 * of the user-triggered same-day scan. The scheduled job does not call API-Football
 * and therefore does not consume, bypass or reset that provider's cooldown.
 */
export async function runD1ScheduledGlobalFootyNomadFixtureStep(
  env: D1WorkerEnv,
  scheduledTime = Date.now(),
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_DATABASE_BINDINGS_MISSING" };
  if (!isGlobalFootyNomadFixtureRefreshSlot(scheduledTime)) {
    return { status: "skipped", reason: "NOT_A_GLOBAL_FIXTURE_REFRESH_SLOT" };
  }

  let ownerId = "";
  try {
    const ownerRows = await db.prepare(
      "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
    ).all<{ id: string }>();
    const owners = ownerRows.results ?? [];
    if (owners.length !== 1 || !owners[0]?.id) {
      return {
        status: "skipped",
        reason: owners.length === 0 ? "NO_ACTIVE_OWNER" : "SINGLE_OWNER_SAFETY_GUARD",
        active_owners_seen: owners.length,
      };
    }
    ownerId = owners[0].id;

    const slot = Math.floor(scheduledTime / (
      GLOBAL_FOOTYNOMAD_FIXTURE_REFRESH_EVERY_HOURS * 60 * 60 * 1000
    ));
    const stateKey = getGlobalFootyNomadFixtureStateDataset(ownerId);
    const previous = await db.prepare(
      "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(stateKey).first<{ last_id: string | null }>();
    const previousState = safeStoredState(previous?.last_id);
    if (Number(previousState["slot"] ?? -1) === slot) {
      return {
        status: "skipped",
        reason: "SLOT_ALREADY_PROCESSED",
        slot,
        window_day_start: previousState["window_day_start"] ?? null,
        fixtures_inserted: Number(previousState["fixtures_inserted"] ?? 0),
        fixtures_updated: Number(previousState["fixtures_updated"] ?? 0),
      };
    }

    const window = getGlobalFootyNomadWindow(scheduledTime);
    if (!window) return { status: "blocked", reason: "BRUSSELS_FIXTURE_WINDOW_INVALID" };
    const startAt = brusselsInputToISO(window.day_start + "T00:00");
    const endAt = brusselsInputToISO(window.day_end_exclusive + "T00:00");
    if (!startAt || !endAt) return { status: "blocked", reason: "BRUSSELS_FIXTURE_WINDOW_INVALID" };

    const fetched = await fetchGlobalFootyNomadWindow(window, Date.now());
    if (fetched.pages_succeeded === 0) {
      const failed = {
        status: "failed",
        slot,
        window_day_start: window.day_start,
        window_day_end_exclusive: window.day_end_exclusive,
        pages_requested: fetched.pages_requested,
        pages_succeeded: 0,
        pages_failed: fetched.pages_failed,
        failed_dates: fetched.failed_dates,
        fixtures_seen: 0,
        fixtures_inserted: 0,
        fixtures_updated: 0,
        fixtures_reused: 0,
        ambiguous_fixtures: 0,
        odds_matches_mirrored: 0,
        error: "FOOTYNOMAD_ALL_SEVEN_DAY_PAGES_FAILED",
      };
      await saveSchedulerState(db, ownerId, failed);
      return failed;
    }

    const rangeStart = new Date(Date.parse(startAt) - MATCH_KICKOFF_TOLERANCE_MS).toISOString();
    const rangeEnd = new Date(Date.parse(endAt) + MATCH_KICKOFF_TOLERANCE_MS).toISOString();
    const existingRows = await db.prepare(
      "SELECT id,owner_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,kickoff_date " +
      "FROM matches INDEXED BY matches_owner_kickoff_idx WHERE owner_id=? AND kickoff_at>=? AND kickoff_at<? " +
      "ORDER BY kickoff_at ASC,id ASC LIMIT 2000",
    ).bind(ownerId, rangeStart, rangeEnd).all<GlobalFootyNomadStoredMatch>();
    const existing = existingRows.results ?? [];
    const exactFootyRows = new Map<string, GlobalFootyNomadStoredMatch[]>();
    for (const row of existing) {
      if (row.source !== "FootyNomad" || !row.external_id) continue;
      const key = String(row.external_id);
      const values = exactFootyRows.get(key) ?? [];
      values.push(row);
      exactFootyRows.set(key, values);
    }

    const writes: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
    const canonicalById = new Map<string, GlobalFootyNomadStoredMatch>();
    let inserted = 0;
    let updated = 0;
    let reused = 0;
    let ambiguous = 0;
    const now = new Date().toISOString();

    for (const fixture of fetched.fixtures) {
      const exact = exactFootyRows.get(fixture.external_id) ?? [];
      if (exact.length > 1) {
        ambiguous += 1;
        continue;
      }

      let existingMatch = exact[0] ?? null;
      if (!existingMatch) {
        const candidates = existing.filter(row => fixtureMatchesExisting(fixture, row));
        if (candidates.length > 1) {
          ambiguous += 1;
          continue;
        }
        existingMatch = candidates[0] ?? null;
      }

      if (existingMatch) {
        const match = existingMatch;
        const isApiFootballCanonical = String(match.source).toLowerCase() === "api-football";
        const isTerminal = terminalMatchStatus(match.status);
        if (isApiFootballCanonical || isTerminal) {
          canonicalById.set(match.id, match);
          reused += 1;
          continue;
        }

        const nextStatus = fixture.status;
        const changed =
          !sameValue(match.competition, fixture.competition) ||
          !sameValue(match.country, fixture.country) ||
          !sameValue(match.gender, fixture.gender) ||
          !sameValue(match.home_team, fixture.home_team) ||
          !sameValue(match.away_team, fixture.away_team) ||
          !sameValue(match.kickoff_at, fixture.kickoff_at) ||
          !sameValue(match.kickoff_date, fixture.kickoff_date) ||
          !sameValue(match.status, nextStatus);
        const canonical: GlobalFootyNomadStoredMatch = {
          ...match,
          competition: fixture.competition,
          country: fixture.country,
          gender: fixture.gender,
          home_team: fixture.home_team,
          away_team: fixture.away_team,
          kickoff_at: fixture.kickoff_at,
          kickoff_date: fixture.kickoff_date,
          status: nextStatus,
        };
        if (changed) {
          writes.push(db.prepare(
            "UPDATE matches SET competition=?,country=?,gender=?,home_team=?,away_team=?,kickoff_at=?,kickoff_date=?,status=?,updated_at=? " +
            "WHERE id=? AND owner_id=?",
          ).bind(
            fixture.competition, fixture.country, fixture.gender, fixture.home_team,
            fixture.away_team, fixture.kickoff_at, fixture.kickoff_date, nextStatus,
            now, match.id, ownerId,
          ));
          updated += 1;
        } else {
          reused += 1;
        }
        canonicalById.set(match.id, canonical);
      } else {
        const id = crypto.randomUUID();
        const match: GlobalFootyNomadStoredMatch = {
          id,
          owner_id: ownerId,
          external_id: fixture.external_id,
          source: "FootyNomad",
          competition: fixture.competition,
          country: fixture.country,
          gender: fixture.gender,
          home_team: fixture.home_team,
          away_team: fixture.away_team,
          kickoff_at: fixture.kickoff_at,
          kickoff_date: fixture.kickoff_date,
          status: fixture.status,
        };
        writes.push(db.prepare(
          "INSERT INTO matches (id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,created_at,updated_at,league,kickoff_date) " +
          "VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ).bind(
          id, ownerId, fixture.external_id, "FootyNomad", fixture.competition,
          fixture.country, fixture.gender, fixture.home_team, fixture.away_team,
          fixture.kickoff_at, fixture.status, now, now, fixture.competition, fixture.kickoff_date,
        ));
        canonicalById.set(id, match);
        inserted += 1;
      }
    }

    if (writes.length > 0) {
      await runD1StatementBatches(db, writes, {
        batchSize: 40,
        pauseMs: 75,
        operationName: "global_footynomad_fixture_refresh",
      });
    }
    const canonicalMatches = [...canonicalById.values()];
    await mirrorD1MatchesToOdds(db, oddsDb, canonicalMatches.map(toD1OddsMatch), now);

    const completed = {
      status: fetched.pages_failed > 0 ? "partial" : "complete",
      slot,
      window_day_start: window.day_start,
      window_day_end_exclusive: window.day_end_exclusive,
      pages_requested: fetched.pages_requested,
      pages_succeeded: fetched.pages_succeeded,
      pages_failed: fetched.pages_failed,
      failed_dates: fetched.failed_dates,
      fixtures_seen: fetched.fixtures.length,
      fixtures_inserted: inserted,
      fixtures_updated: updated,
      fixtures_reused: reused,
      ambiguous_fixtures: ambiguous,
      odds_matches_mirrored: canonicalMatches.length,
      request_ceiling_per_run: GLOBAL_FOOTYNOMAD_LOOKAHEAD_DAYS,
      error: null,
    };
    await saveSchedulerState(db, ownerId, completed);
    return completed;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "GLOBAL_FOOTYNOMAD_FIXTURE_REFRESH_FAILED";
    const failed = {
      status: "failed",
      slot: Math.floor(scheduledTime / (
        GLOBAL_FOOTYNOMAD_FIXTURE_REFRESH_EVERY_HOURS * 60 * 60 * 1000
      )),
      error: reason.slice(0, 120),
    };
    if (ownerId) {
      try {
        await saveSchedulerState(db, ownerId, failed);
      } catch {
        // Preserve the original storage/provider error in scheduled logs only.
      }
    }
    return failed;
  }
}
