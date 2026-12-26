import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { importD1GlobalPropLineQuotes, type D1GlobalPropLineImportStats } from "./d1-propline-importer";
import { isUpcomingPreMatchFixture } from "./api-football-team-matching";
import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

const STATE_PREFIX = "global_propline_scheduler_v1:";
const MAX_SPORT_KEYS_PER_STEP = 6;
const MAX_TARGET_FIXTURES = 2_500;
const GLOBAL_TARGET_WINDOW_DAYS = 7;

export function getGlobalPropLineSchedulerStateDataset(ownerId: string): string {
  return STATE_PREFIX + ownerId;
}

export interface GlobalPropLineCursorState {
  last_slot?: string;
  sport_cursor?: number;
  status?: string;
}

export interface GlobalPropLineScheduleSummary {
  status: "skipped" | "running" | "imported" | "no_quotes" | "provider_error";
  reason?: string;
  targets?: number;
  sports_total?: number;
  sports_checked?: number;
  sports_selected?: number;
  next_sport_cursor?: number;
  requests?: number;
  provider_fixtures?: number;
  matched_fixtures?: number;
  fixtures_with_quotes?: number;
  quotes_saved?: number;
  bookmakers_with_quotes?: number;
  bookmaker_names?: string[];
  unsupported_scopes?: D1GlobalPropLineImportStats["unsupported_scopes"];
  budget?: {
    max_sport_keys_per_slot: number;
    max_requests_per_slot: number;
    cron_slots_per_day: number;
    maximum_scheduled_requests_per_day: number;
  };
  updated_at?: string;
}

export function isGlobalPropLineTargetMatch(row: {
  country?: unknown;
  competition?: unknown;
  gender?: unknown;
  home_team?: unknown;
  away_team?: unknown;
  kickoff_at?: unknown;
  status?: unknown;
}, nowMs = Date.now()): boolean {
  const country = String(row.country ?? "").trim();
  const competition = String(row.competition ?? "").trim();
  const home = String(row.home_team ?? "").trim();
  const away = String(row.away_team ?? "").trim();
  const gender = String(row.gender ?? "").trim().toLowerCase();
  if (!country || !competition || !home || !away) return false;
  if (!["men", "male", "m", "mens", "men senior"].includes(gender)) return false;
  if (isWomensTeam(home + " " + away + " " + competition)) return false;
  if (isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away)) return false;
  const type = getGlobalCompetitionTypeFromName(competition);
  if (!isEligibleApiFootballGlobalTargetCompetition(country, competition, type)) return false;
  return isUpcomingPreMatchFixture(String(row.status ?? ""), String(row.kickoff_at ?? ""), nowMs);
}

/** One owner only; this project intentionally has one active Moneyball account. */
async function readSingleActiveOwner(db: D1DatabaseBinding): Promise<string | null> {
  const result = await db.prepare(
    "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
  ).all<{ id: string }>();
  const owners = result.results ?? [];
  return owners.length === 1 && owners[0]?.id ? owners[0].id : null;
}

async function readSchedulerState(
  db: D1DatabaseBinding,
  ownerId: string,
): Promise<GlobalPropLineCursorState> {
  const row = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(getGlobalPropLineSchedulerStateDataset(ownerId)).first<{ last_id: string | null }>();
  try {
    const parsed: unknown = JSON.parse(String(row?.last_id ?? "null"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as GlobalPropLineCursorState;
    }
  } catch {
    // Invalid saved progress fails to a clean cursor; no provider data is trusted here.
  }
  return {};
}

async function saveSchedulerState(
  db: D1DatabaseBinding,
  ownerId: string,
  state: GlobalPropLineScheduleSummary & GlobalPropLineCursorState,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const payload = { ...state, updated_at: updatedAt };
  const saved = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
      "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    getGlobalPropLineSchedulerStateDataset(ownerId),
    JSON.stringify(payload),
    Number(state.quotes_saved ?? 0),
    Number(state.targets ?? 0),
    String(state.status ?? "unknown"),
    updatedAt,
  ).run();
  if (!saved.success) throw new Error("GLOBAL_PROPLINE_SCHEDULER_STATE_SAVE_FAILED");
}

/**
 * Scheduled fresh GLOBAL odds refresh using only the configured free PropLine
 * bulk endpoint. Every slot is capped at six active competitions plus the
 * catalogue read (7 requests maximum). At 48 half-hour slots this reserves at
 * most 336 requests/day, below the 1,000/day free-tier ceiling. A persisted
 * rotating cursor prevents one league from starving other supported leagues.
 */
export async function runD1ScheduledGlobalPropLineOddsStep(
  env: D1WorkerEnv,
  scheduledTime = Date.now(),
): Promise<GlobalPropLineScheduleSummary> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  const apiKey = env.PROPLINE_API_KEY?.trim() ?? "";
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  if (!apiKey) return { status: "skipped", reason: "PROPLINE_API_KEY_NOT_CONFIGURED" };

  let ownerId: string | null = null;
  let prior: GlobalPropLineCursorState = {};
  const slot = Number.isFinite(scheduledTime)
    ? new Date(scheduledTime).toISOString()
    : new Date().toISOString();
  try {
    ownerId = await readSingleActiveOwner(db);
    if (!ownerId) return { status: "skipped", reason: "SINGLE_OWNER_SAFETY_GUARD" };

    prior = await readSchedulerState(db, ownerId);
    if (String(prior.last_slot ?? "") === slot) {
      return { status: "skipped", reason: "DUPLICATE_SCHEDULED_SLOT" };
    }

    const now = new Date(scheduledTime).getTime();
    const from = new Date(now).toISOString();
    const until = new Date(now + GLOBAL_TARGET_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const rows = await db.prepare(
      "SELECT id,owner_id,country,competition,gender,home_team,away_team,kickoff_at,status " +
      "FROM matches WHERE owner_id=? AND kickoff_at>=? AND kickoff_at<? " +
      "AND lower(trim(COALESCE(status,''))) IN ('scheduled','ns','not_started','tbd','time_to_be_defined') " +
      "ORDER BY kickoff_at ASC,id ASC LIMIT ?",
    ).bind(ownerId, from, until, MAX_TARGET_FIXTURES).all<{
      id: string;
      owner_id: string;
      country: string;
      competition: string | null;
      gender: string;
      home_team: string;
      away_team: string;
      kickoff_at: string;
      status: string;
    }>();

    const targets = (rows.results ?? []).filter(row =>
      isGlobalPropLineTargetMatch(row, now),
    );
    if (!targets.length) {
      const empty: GlobalPropLineScheduleSummary = {
        status: "no_quotes",
        reason: "NO_UPCOMING_ELIGIBLE_GLOBAL_TARGETS",
        targets: 0,
        requests: 0,
        quotes_saved: 0,
        budget: {
          max_sport_keys_per_slot: MAX_SPORT_KEYS_PER_STEP,
          max_requests_per_slot: MAX_SPORT_KEYS_PER_STEP + 1,
          cron_slots_per_day: 48,
          maximum_scheduled_requests_per_day: 48 * (MAX_SPORT_KEYS_PER_STEP + 1),
        },
      };
      await saveSchedulerState(db, ownerId, { ...empty, last_slot: slot, sport_cursor: 0 });
      return empty;
    }

    // Claim this slot before contacting the provider. A retried Cloudflare
    // scheduled event must not duplicate the same free-tier request batch.
    await saveSchedulerState(db, ownerId, {
      status: "running",
      reason: "PROP_LINE_SLOT_CLAIMED",
      targets: targets.length,
      last_slot: slot,
      sport_cursor: Number(prior.sport_cursor ?? 0),
      budget: {
        max_sport_keys_per_slot: MAX_SPORT_KEYS_PER_STEP,
        max_requests_per_slot: MAX_SPORT_KEYS_PER_STEP + 1,
        cron_slots_per_day: 48,
        maximum_scheduled_requests_per_day: 48 * (MAX_SPORT_KEYS_PER_STEP + 1),
      },
    });

    const imported = await importD1GlobalPropLineQuotes(apiKey, targets, oddsDb, {
      max_sport_keys: MAX_SPORT_KEYS_PER_STEP,
      sport_cursor: Number(prior.sport_cursor ?? 0),
    });
    const summary: GlobalPropLineScheduleSummary = {
      status: imported.status === "imported" ? "imported"
        : imported.status === "provider_error" ? "provider_error"
        : "no_quotes",
      ...(imported.error ? { reason: imported.error } : {}),
      targets: targets.length,
      sports_total: imported.sports_total,
      sports_checked: imported.sports_checked,
      sports_selected: imported.sports_selected,
      next_sport_cursor: imported.next_sport_cursor,
      requests: imported.requests,
      provider_fixtures: imported.provider_fixtures,
      matched_fixtures: imported.matched_fixtures,
      fixtures_with_quotes: imported.fixtures_with_quotes,
      quotes_saved: imported.quotes_saved,
      bookmakers_with_quotes: imported.bookmakers_with_quotes,
      bookmaker_names: imported.bookmaker_names,
      unsupported_scopes: imported.unsupported_scopes,
      budget: {
        max_sport_keys_per_slot: MAX_SPORT_KEYS_PER_STEP,
        max_requests_per_slot: MAX_SPORT_KEYS_PER_STEP + 1,
        cron_slots_per_day: 48,
        maximum_scheduled_requests_per_day: 48 * (MAX_SPORT_KEYS_PER_STEP + 1),
      },
    };
    await saveSchedulerState(db, ownerId, {
      ...summary,
      last_slot: slot,
      sport_cursor: imported.next_sport_cursor,
    });
    return summary;
  } catch (error) {
    const summary: GlobalPropLineScheduleSummary = {
      status: "provider_error",
      reason: error instanceof Error ? error.message.slice(0, 100) : "GLOBAL_PROPLINE_SCHEDULER_FAILED",
    };
    if (ownerId) {
      try {
        await saveSchedulerState(db, ownerId, {
          ...summary,
          last_slot: slot,
          sport_cursor: Number(prior.sport_cursor ?? 0),
        });
      } catch {
        // Keep the original scheduler failure visible in the scheduled log.
      }
    }
    return summary;
  }
}
