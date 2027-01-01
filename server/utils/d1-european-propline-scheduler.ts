import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { importD1PropLineOdds, type PropLineImportStats } from "./d1-propline-import";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "./d1-odds-match-mirror";
import { isUpcomingPreMatchFixture } from "./api-football-team-matching";
import { isEligibleEuropeanMatch } from "../../src/lib/domain";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import {
  addCalendarDaysToDayKey,
  brusselsDayKey,
  brusselsInputToISO,
} from "../../src/lib/time";
import { propLineSportAliasesForTarget, type PropLineTarget } from "./d1-propline";

const MAX_EUROPE_SCOPES_PER_SLOT = 6;
const MAX_REQUESTS_PER_SLOT = MAX_EUROPE_SCOPES_PER_SLOT + 1; // /sports + one bulk request per selected league
const MAX_REQUESTS_PER_DAY = MAX_REQUESTS_PER_SLOT * 48; // 336; GLOBAL uses up to 624 of the same 1,000 free requests.
const LOOKAHEAD_DAYS = 2;
const SLOT_MS = 30 * 60 * 1000;
const STATE_PREFIX = "propline_europe_odds_scheduler_v1:";

export interface EuropeanPropLineScheduledMatch extends PropLineTarget {
  external_id: string;
  source: string;
  gender: string;
}

export interface EuropeanPropLineScheduledScope {
  key: string;
  country: string;
  competition: string;
  matches: EuropeanPropLineScheduledMatch[];
}

function toD1OddsMirrorMatch(match: EuropeanPropLineScheduledMatch): D1OddsMirrorMatch {
  return {
    id: match.id,
    owner_id: match.owner_id,
    external_id: String(match.external_id ?? match.id),
    source: String(match.source ?? "API-FOOTBALL"),
    competition: match.competition,
    country: match.country,
    gender: String(match.gender ?? "men"),
    home_team: match.home_team,
    away_team: match.away_team,
    kickoff_at: match.kickoff_at,
    kickoff_date: brusselsDayKey(match.kickoff_at),
    status: String(match.status ?? "scheduled"),
  };
}

export function getEuropeanPropLineSchedulerStateDataset(ownerId: string): string {
  return STATE_PREFIX + String(ownerId ?? "").trim();
}

export function isEuropeanPropLineCronSlot(scheduledTime: number): boolean {
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime <= 0) return false;
  const minute = new Date(scheduledTime).getUTCMinutes();
  return minute === 0 || minute === 30;
}

export function getEuropeanPropLineOddsWindow(scheduledTime: number): {
  day_start: string;
  day_end_exclusive: string;
  start_at: string;
  end_at: string;
} | null {
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime <= 0) return null;
  try {
    const dayStart = brusselsDayKey(new Date(scheduledTime));
    const dayEndExclusive = addCalendarDaysToDayKey(dayStart, LOOKAHEAD_DAYS);
    const startAt = brusselsInputToISO(dayStart + "T00:00");
    const endAt = brusselsInputToISO(dayEndExclusive + "T00:00");
    if (!startAt || !endAt) return null;
    return { day_start: dayStart, day_end_exclusive: dayEndExclusive, start_at: startAt, end_at: endAt };
  } catch {
    return null;
  }
}

export function isEuropeanPropLineTargetMatch(
  match: EuropeanPropLineScheduledMatch,
  nowMs = Date.now(),
): boolean {
  return isUpcomingPreMatchFixture(match.status, match.kickoff_at, nowMs) &&
    ["men", "male", "m", "mens", "men senior"].includes(String(match.gender ?? "").trim().toLowerCase()) &&
    !isExcludedSeniorTeam(match.home_team) &&
    !isExcludedSeniorTeam(match.away_team) &&
    !isWomensTeam(match.home_team + " " + match.away_team + " " + match.competition) &&
    isEligibleEuropeanMatch(match as never);
}

export function selectEuropeanPropLineScheduledScopes(
  matches: EuropeanPropLineScheduledMatch[],
  cursor: number,
  maximumScopes = MAX_EUROPE_SCOPES_PER_SLOT,
): { scopes: EuropeanPropLineScheduledScope[]; next_cursor: number; total_scopes: number } {
  const groups = new Map<string, EuropeanPropLineScheduledScope>();
  for (const match of matches) {
    const country = String(match.country ?? "").trim();
    const competition = String(match.competition ?? "").trim();
    if (!country || !competition || propLineSportAliasesForTarget(country, competition, "europe").length === 0) continue;
    const key = country.toLowerCase() + "|" + competition.toLowerCase();
    const group = groups.get(key) ?? { key, country, competition, matches: [] };
    if (!group.matches.some(item => item.id === match.id)) group.matches.push(match);
    groups.set(key, group);
  }
  const allScopes = [...groups.values()].sort((left, right) =>
    left.country.localeCompare(right.country) || left.competition.localeCompare(right.competition));
  if (!allScopes.length) return { scopes: [], next_cursor: 0, total_scopes: 0 };
  const safeMaximum = Number.isSafeInteger(maximumScopes)
    ? Math.max(1, Math.min(MAX_EUROPE_SCOPES_PER_SLOT, maximumScopes))
    : MAX_EUROPE_SCOPES_PER_SLOT;
  const start = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor % allScopes.length : 0;
  const count = Math.min(safeMaximum, allScopes.length);
  return {
    scopes: Array.from({ length: count }, (_, index) => allScopes[(start + index) % allScopes.length]!),
    next_cursor: (start + count) % allScopes.length,
    total_scopes: allScopes.length,
  };
}

function safeStoredState(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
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
    slot: Number(state["slot"] ?? 0),
    cursor: Number(state["cursor"] ?? 0),
    total_scopes: Number(state["total_scopes"] ?? 0),
    scopes_queried: Number(state["scopes_queried"] ?? 0),
    matches_seen: Number(state["matches_seen"] ?? 0),
    matches_queried: Number(state["matches_queried"] ?? 0),
    requests: Number(state["requests"] ?? 0),
    quotes_saved: Number(state["quotes_saved"] ?? 0),
    provider_fixtures: Number(state["provider_fixtures"] ?? 0),
    fixtures_with_quotes: Number(state["fixtures_with_quotes"] ?? 0),
    provider_status: String(state["provider_status"] ?? "").slice(0, 40) || null,
    bookmaker_names: Array.isArray(state["bookmaker_names"])
      ? (state["bookmaker_names"] as unknown[]).map(value => String(value).slice(0, 80)).slice(0, 20)
      : [],
    unsupported_scopes: Array.isArray(state["unsupported_scopes"])
      ? (state["unsupported_scopes"] as unknown[]).slice(0, 40).map(value => {
          const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
          return {
            country: String(item["country"] ?? "").slice(0, 80),
            competition: String(item["competition"] ?? "").slice(0, 100),
            fixture_count: Math.max(0, Math.min(1200, Number(item["fixture_count"] ?? 0))),
            reason: item["reason"] === "sport_not_active" ? "sport_not_active" : "competition_not_mapped",
            candidate_sport_keys: Array.isArray(item["candidate_sport_keys"])
              ? item["candidate_sport_keys"].map(key => String(key).slice(0, 100)).slice(0, 8)
              : [],
          };
        })
      : [],
    error: String(state["error"] ?? "").slice(0, 120) || null,
    updated_at: updatedAt,
  };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES(?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    getEuropeanPropLineSchedulerStateDataset(ownerId),
    JSON.stringify(payload),
    payload.quotes_saved,
    payload.matches_seen,
    status,
    updatedAt,
  ).run();
  if (!result.success) throw new Error("EUROPE_PROPLINE_SCHEDULER_STATE_SAVE_FAILED");
}

/**
 * Free EUROPA bulk odds poller. It processes no more than six allow-listed
 * competitions every thirty minutes. Combined with the existing GLOBAL
 * 624/day ceiling, its 336/day ceiling leaves forty requests below PropLine's
 * published 1,000-request/day Free tier. Unknown leagues are never queried.
 */
export async function runD1ScheduledEuropeanPropLineOddsStep(
  env: D1WorkerEnv,
  scheduledTime = Date.now(),
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  const apiKey = env.PROPLINE_API_KEY ?? "";
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  if (!apiKey.trim()) return { status: "skipped", reason: "PROPLINE_API_KEY_NOT_CONFIGURED" };
  if (!isEuropeanPropLineCronSlot(scheduledTime)) return { status: "skipped", reason: "NOT_A_30_MINUTE_SLOT" };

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

    const slot = Math.floor(scheduledTime / SLOT_MS);
    const stateKey = getEuropeanPropLineSchedulerStateDataset(ownerId);
    const previous = await db.prepare(
      "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(stateKey).first<{ last_id: string | null }>();
    const previousState = safeStoredState(previous?.last_id);
    if (Number(previousState["slot"] ?? -1) === slot) {
      return {
        status: "skipped",
        reason: "SLOT_ALREADY_PROCESSED",
        slot,
        cursor: Number(previousState["cursor"] ?? 0),
      };
    }

    const oddsWindow = getEuropeanPropLineOddsWindow(scheduledTime);
    if (!oddsWindow) return { status: "blocked", reason: "BRUSSELS_ODDS_WINDOW_INVALID" };

    const matchRows = await db.prepare(
      "SELECT id,owner_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status " +
      "FROM matches INDEXED BY matches_owner_kickoff_idx WHERE owner_id=? AND kickoff_at>=? AND kickoff_at<? " +
      "ORDER BY kickoff_at ASC,id ASC LIMIT 1200",
    ).bind(ownerId, oddsWindow.start_at, oddsWindow.end_at).all<EuropeanPropLineScheduledMatch>();
    const eligible = (matchRows.results ?? []).filter(match =>
      isEuropeanPropLineTargetMatch(match, scheduledTime),
    );
    const selected = selectEuropeanPropLineScheduledScopes(
      eligible,
      Number(previousState["cursor"] ?? 0),
    );
    const selectedMatches = selected.scopes.flatMap(scope => scope.matches);

    if (!selectedMatches.length) {
      const stats = await importD1PropLineOdds(apiKey, eligible, oddsDb, true, "europe");
      const completed = {
        status: "complete",
        slot,
        cursor: selected.next_cursor,
        total_scopes: selected.total_scopes,
        scopes_queried: 0,
        matches_seen: eligible.length,
        matches_queried: 0,
        requests: stats.requests,
        quotes_saved: 0,
        bookmaker_names: stats.bookmaker_names,
        unsupported_scopes: stats.unsupported_scopes,
        provider_status: stats.status,
        error: stats.error ?? null,
        request_ceiling_per_slot: MAX_REQUESTS_PER_SLOT,
        daily_request_ceiling: MAX_REQUESTS_PER_DAY,
      };
      await saveSchedulerState(db, ownerId, completed);
      return completed;
    }

    const capturedAt = new Date().toISOString();
    await mirrorD1MatchesToOdds(
      db,
      oddsDb,
      selectedMatches.map(toD1OddsMirrorMatch),
      capturedAt,
    );
    const stats: PropLineImportStats = await importD1PropLineOdds(
      apiKey,
      selectedMatches,
      oddsDb,
      false,
      "europe",
    );
    const completed = {
      status: stats.status === "provider_error" ? "failed" : "complete",
      slot,
      cursor: selected.next_cursor,
      total_scopes: selected.total_scopes,
      scopes_queried: selected.scopes.length,
      matches_seen: eligible.length,
      matches_queried: selectedMatches.length,
      requests: stats.requests,
      quotes_saved: stats.quotes_saved,
      provider_fixtures: stats.provider_fixtures,
      fixtures_with_quotes: stats.fixtures_with_quotes,
      bookmaker_names: stats.bookmaker_names,
      unsupported_scopes: stats.unsupported_scopes,
      provider_status: stats.status,
      error: stats.error ?? null,
      request_ceiling_per_slot: MAX_REQUESTS_PER_SLOT,
      daily_request_ceiling: MAX_REQUESTS_PER_DAY,
    };
    await saveSchedulerState(db, ownerId, completed);
    return completed;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "EUROPE_PROPLINE_SCHEDULED_STEP_FAILED";
    const failed = { status: "failed", reason: reason.slice(0, 120) };
    if (ownerId) {
      try {
        await saveSchedulerState(db, ownerId, {
          ...failed,
          slot: Math.floor(scheduledTime / SLOT_MS),
        });
      } catch {
        // Preserve the original provider/storage error in scheduled logs only.
      }
    }
    return failed;
  }
}
