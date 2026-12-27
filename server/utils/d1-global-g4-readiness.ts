import type { D1DatabaseBinding } from "./d1-auth";
import { isFreshConfirmedProviderQuote } from "../../supabase/functions/_shared/provider-odds-validation";
import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { isFutureBrusselsKickoffWithinDays } from "../../src/lib/time";
import { isUpcomingPreMatchFixture } from "./api-football-team-matching";

export interface D1GlobalG4QuoteRow extends Record<string, unknown> {
  id: string;
  match_id: string;
  provider: string;
  provider_fixture_id: string;
  bookmaker: string;
  odds: number | string;
  suspended: number | boolean;
  phase: string;
  captured_at: string;
  provider_polled_at: string;
  price_timestamp: string;
  mapped_market: string;
  mapped_selection: string;
  country: string;
  competition: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  match_status: string;
}

export interface D1GlobalG4Readiness {
  gate: "PASS" | "PARTIAL" | "BLOCKED";
  fresh_global_fixtures: number;
  named_bookmakers: number;
  fresh_quote_rows: number;
  complete_1x2_triplets: number;
  fixtures_with_complete_1x2_triplets: number;
  rejected_quote_rows: number;
  rejected_quote_rows_by_reason: Record<string, number>;
  generated_at: string;
}

const G4_SELECT = [
  "o.id AS id",
  "o.match_id AS match_id",
  "o.provider AS provider",
  "o.provider_fixture_id AS provider_fixture_id",
  "o.bookmaker AS bookmaker",
  "o.odds AS odds",
  "o.suspended AS suspended",
  "o.phase AS phase",
  "o.captured_at AS captured_at",
  "o.provider_polled_at AS provider_polled_at",
  "o.price_timestamp AS price_timestamp",
  "o.mapped_market AS mapped_market",
  "o.mapped_selection AS mapped_selection",
  "m.country AS country",
  "m.competition AS competition",
  "m.gender AS gender",
  "m.home_team AS home_team",
  "m.away_team AS away_team",
  "m.kickoff_at AS kickoff_at",
  "m.status AS match_status",
].join(", ");

/** Same match eligibility, freshness, triplet grouping and G4 thresholds as the production audit. */
export function evaluateD1GlobalG4Readiness(
  rows: D1GlobalG4QuoteRow[],
  now = new Date(),
): D1GlobalG4Readiness {
  const nowMs = now.getTime();
  const valid: D1GlobalG4QuoteRow[] = [];
  let rejected = 0;
  const rejectedByReason: Record<string, number> = {};
  const reject = (reason: string) => {
    rejected++;
    rejectedByReason[reason] = (rejectedByReason[reason] ?? 0) + 1;
  };

  for (const row of rows) {
    const country = String(row.country ?? "").trim();
    const competition = String(row.competition ?? "").trim();
    const home = String(row.home_team ?? "").trim();
    const away = String(row.away_team ?? "").trim();
    const type = getGlobalCompetitionTypeFromName(competition);
    const gender = String(row.gender ?? "").trim().toLowerCase();
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    const globalMatch = Boolean(country && competition &&
      isEligibleApiFootballGlobalTargetCompetition(country, competition, type) &&
      ["men", "male", "m", "mens", "men senior"].includes(gender) &&
      !isWomensTeam(home + " " + away + " " + competition) &&
      !isExcludedSeniorTeam(home) && !isExcludedSeniorTeam(away) &&
      Number.isFinite(kickoff) && kickoff > nowMs &&
      isFutureBrusselsKickoffWithinDays(String(row.kickoff_at), nowMs, 7) &&
      isUpcomingPreMatchFixture(row.match_status, row.kickoff_at, nowMs));
    const quote = {
      provider: row.provider,
      bookmaker: row.bookmaker,
      odds: row.odds,
      phase: row.phase,
      suspended: row.suspended === true || Number(row.suspended) === 1,
      mapped_market: row.mapped_market,
      mapped_selection: row.mapped_selection,
      captured_at: row.captured_at,
      provider_polled_at: row.provider_polled_at,
      price_timestamp: row.price_timestamp,
    };
    if (!globalMatch) {
      reject("GLOBAL_FIXTURE_SCOPE_OR_PREMATCH");
      continue;
    }
    if (!String(row.provider_fixture_id ?? "").trim()) {
      reject("MISSING_PROVIDER_FIXTURE_ID");
      continue;
    }
    if (!isFreshConfirmedProviderQuote(quote, nowMs)) {
      reject("QUOTE_NOT_FRESH_OR_CONFIRMED");
      continue;
    }
    const market = String(row.mapped_market ?? "").trim().toUpperCase();
    const selection = String(row.mapped_selection ?? "").trim().toUpperCase();
    if (market !== "1X2" || !["1", "X", "2"].includes(selection)) {
      reject("UNSUPPORTED_MARKET_SELECTION");
      continue;
    }
    valid.push(row);
  }

  const fixtures = new Set(valid.map(row => String(row.match_id)));
  const bookmakers = new Set(valid.map(row => String(row.bookmaker).trim()));
  const groups = new Map<string, Set<string>>();
  for (const row of valid) {
    const key = [
      String(row.match_id),
      String(row.provider).trim(),
      String(row.bookmaker).trim(),
    ].join("|");
    const values = groups.get(key) ?? new Set<string>();
    values.add(String(row.mapped_selection).trim().toUpperCase());
    groups.set(key, values);
  }
  const tripletGroups = [...groups.entries()].filter(([, values]) =>
    values.has("1") && values.has("X") && values.has("2")
  );
  const tripletFixtures = new Set(tripletGroups.map(([key]) => key.split("|")[0]));
  const gate = fixtures.size >= 3 && tripletGroups.length >= 3
    ? "PASS"
    : valid.length > 0 ? "PARTIAL" : "BLOCKED";
  return {
    gate,
    fresh_global_fixtures: fixtures.size,
    named_bookmakers: bookmakers.size,
    fresh_quote_rows: valid.length,
    complete_1x2_triplets: tripletGroups.length,
    fixtures_with_complete_1x2_triplets: tripletFixtures.size,
    rejected_quote_rows: rejected,
    rejected_quote_rows_by_reason: rejectedByReason,
    generated_at: now.toISOString(),
  };
}

export async function readD1GlobalG4Readiness(
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  now = new Date(),
): Promise<D1GlobalG4Readiness> {
  const start = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString();
  const from = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000).toISOString();
  const to = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000).toISOString();
  const result = await oddsDb.prepare(
    "SELECT " + G4_SELECT +
    " FROM provider_odds o INDEXED BY provider_odds_owner_match_capture_idx " +
    "INNER JOIN matches m ON m.id=o.match_id AND m.owner_id=o.owner_id " +
    "WHERE o.owner_id=? AND o.captured_at>=? AND o.mapped_market='1X2' " +
    "AND o.mapped_selection IN ('1','X','2') AND m.kickoff_at>=? AND m.kickoff_at<=? " +
    "ORDER BY m.kickoff_at ASC,o.captured_at DESC,o.id DESC",
  ).bind(ownerId, start, from, to).all<D1GlobalG4QuoteRow>();
  return evaluateD1GlobalG4Readiness(result.results ?? [], now);
}
