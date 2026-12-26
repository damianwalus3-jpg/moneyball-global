import { readFile } from "node:fs/promises";
import {
  isEligibleApiFootballGlobalTargetCompetition,
  getGlobalCompetitionTypeFromName,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isWomensTeam, isExcludedSeniorTeam } from "../../supabase/functions/_shared/team-normalization";
import { isFreshConfirmedProviderQuote } from "../../supabase/functions/_shared/provider-odds-validation";

type Row = Record<string, unknown>;
function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function extractRows(payload: unknown): Row[] {
  const sets: Row[][] = [];
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 8 || value == null) return;
    if (Array.isArray(value)) {
      if (value.length && value.every(item => isRecord(item) && Array.isArray(item["results"]))) {
        for (const item of value) sets.push(item["results"] as Row[]);
      } else for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!isRecord(value)) return;
    if (Array.isArray(value["results"])) {
      const results = value["results"];
      if (results.length && results.some(item => isRecord(item) && Array.isArray(item["results"]))) visit(results, depth + 1);
      else sets.push(results.filter(isRecord));
      return;
    }
    if ("result" in value) visit(value["result"], depth + 1);
  };
  visit(payload);
  if (!sets.length) throw new Error("Wrangler output contains no result set.");
  return sets[0] ?? [];
}
function value(row: Row, key: string): string {
  return String(row[key] ?? "").trim();
}
function brusselsDay(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: "year" | "month" | "day") =>
    parts.find(value => value.type === type)?.value ?? "";
  const year = part("year");
  const month = part("month");
  const day = part("day");
  const isDigits = (value: string, length: number) =>
    value.length === length && [...value].every(character => character >= "0" && character <= "9");
  if (!isDigits(year, 4) || !isDigits(month, 2) || !isDigits(day, 2)) {
    throw new Error("GLOBAL_G4_BRUSSELS_DATE_FORMAT_INVALID");
  }
  return year + "-" + month + "-" + day;
}
/** Calendar-day arithmetic is performed on validated UTC date keys, not elapsed local hours. */
function addBrusselsCalendarDays(dayKey: string, days: number): string {
  const parts = dayKey.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (parts.length !== 3 || !Number.isSafeInteger(year) || year < 1900 || year > 9999 ||
      !Number.isSafeInteger(month) || month < 1 || month > 12 ||
      !Number.isSafeInteger(day) || day < 1 || day > 31 ||
      !Number.isSafeInteger(days) || Math.abs(days) > 366) {
    throw new Error("GLOBAL_G4_INVALID_DAY_WINDOW");
  }
  const start = new Date(Date.UTC(year, month - 1, day));
  if (start.toISOString().slice(0, 10) !== dayKey) {
    throw new Error("GLOBAL_G4_INVALID_DAY_WINDOW");
  }
  start.setUTCDate(start.getUTCDate() + days);
  return start.toISOString().slice(0, 10);
}
type ProviderAgeDiagnostic = {
  rows_considered: number;
  accepted_rows: number;
  rejected_by_reason: Record<string, number>;
  capture_age_ms: number[];
  provider_poll_age_ms: number[];
  price_timestamp_age_ms: number[];
};

function ageSummary(values: number[]) {
  if (!values.length) return { count: 0, min_ms: null, median_ms: null, p95_ms: null, max_ms: null };
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)]!;
  return {
    count: sorted.length,
    min_ms: sorted[0]!,
    median_ms: percentile(0.5),
    p95_ms: percentile(0.95),
    max_ms: sorted[sorted.length - 1]!,
  };
}

function isMenSenior(row: Row): boolean {
  const gender = value(row, "gender").toLowerCase();
  const home = value(row, "home_team");
  const away = value(row, "away_team");
  const competition = value(row, "competition");
  return ["men", "male", "m", "mens", "men senior"].includes(gender) &&
    !isWomensTeam(home + " " + away + " " + competition) &&
    !isExcludedSeniorTeam(home) && !isExcludedSeniorTeam(away);
}
function isGlobalMatch(row: Row): boolean {
  const country = value(row, "country");
  const competition = value(row, "competition");
  if (!country || !competition || !isMenSenior(row)) return false;
  const type = getGlobalCompetitionTypeFromName(competition);
  return isEligibleApiFootballGlobalTargetCompetition(country, competition, type);
}

/** Match rows can originate from API-Football (NS/TBD), browser mapping, or
 * supported public feeds. Accept only explicit pre-match aliases; never infer
 * that an unknown/live/finished status is scheduled from kickoff alone.
 */
export function isGlobalPrematchStatus(status: unknown): boolean {
  const normalized = String(status ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
  return ["scheduled", "ns", "not_started", "tbd", "time_to_be_defined"].includes(normalized);
}

export function auditGlobalPrematchQuotes(rows: Row[], nowMs = Date.now()) {
  const today = brusselsDay(new Date(nowMs));
  const endDayExclusive = addBrusselsCalendarDays(today, 7);
  const globalRows = rows.filter(isGlobalMatch);
  const upcomingMatches = new Map<string, Row>();
  const scheduledTodayMatches = new Set<string>();
  const matchStatusCounts = new Map<string, Set<string>>();
  const rejectedFixtureCounts = {
    invalid_kickoff: new Set<string>(),
    kickoff_not_future: new Set<string>(),
    kickoff_outside_seven_day_window: new Set<string>(),
    status_not_prematch: new Set<string>(),
  };
  for (const row of globalRows) {
    const matchId = value(row, "match_id");
    const status = value(row, "match_status").toLowerCase() || "(empty)";
    const statuses = matchStatusCounts.get(matchId) ?? new Set<string>();
    statuses.add(status);
    matchStatusCounts.set(matchId, statuses);
    const kickoff = Date.parse(value(row, "kickoff_at"));
    if (!Number.isFinite(kickoff)) {
      rejectedFixtureCounts.invalid_kickoff.add(matchId);
      continue;
    }
    const kickoffDay = brusselsDay(new Date(kickoff));
    if (kickoffDay < today || kickoffDay >= endDayExclusive) {
      rejectedFixtureCounts.kickoff_outside_seven_day_window.add(matchId);
      continue;
    }
    if (kickoff <= nowMs) {
      rejectedFixtureCounts.kickoff_not_future.add(matchId);
      continue;
    }
    if (!isGlobalPrematchStatus(row["match_status"])) {
      rejectedFixtureCounts.status_not_prematch.add(matchId);
      continue;
    }
    upcomingMatches.set(matchId, row);
    if (kickoffDay === today) scheduledTodayMatches.add(matchId);
  }

  const freshRows: Row[] = [];
  const providerDiagnostics = new Map<string, ProviderAgeDiagnostic>();
  const rejected = {
    missing_provider_fixture_id: 0,
    missing_provider: 0,
    missing_bookmaker: 0,
    excluded_provider: 0,
    invalid_odds: 0,
    invalid_market_or_selection: 0,
    not_prematch: 0,
    suspended: 0,
    missing_capture_timestamp: 0,
    stale_capture_timestamp: 0,
    future_capture_timestamp: 0,
    missing_provider_poll_timestamp: 0,
    stale_provider_poll_timestamp: 0,
    future_provider_poll_timestamp: 0,
    missing_price_timestamp: 0,
    stale_price_timestamp: 0,
    future_price_timestamp: 0,
    invalid_or_old_quote_other: 0,
    not_global_or_outside_window: 0,
  };
  for (const row of rows) {
    const matchId = value(row, "match_id");
    const match = upcomingMatches.get(matchId);
    if (!match) {
      rejected.not_global_or_outside_window += 1;
      continue;
    }
    if (!value(row, "provider_fixture_id")) {
      rejected.missing_provider_fixture_id += 1;
      continue;
    }
    const providerKey = value(row, "provider") || "(missing)";
    const providerDiagnostic = providerDiagnostics.get(providerKey) ?? {
      rows_considered: 0,
      accepted_rows: 0,
      rejected_by_reason: {},
      capture_age_ms: [],
      provider_poll_age_ms: [],
      price_timestamp_age_ms: [],
    };
    providerDiagnostic.rows_considered += 1;
    const capturedTimestamp = Date.parse(value(row, "captured_at"));
    const polledTimestamp = Date.parse(value(row, "provider_polled_at"));
    const priceTimestamp = Date.parse(value(row, "price_timestamp"));
    if (Number.isFinite(capturedTimestamp)) providerDiagnostic.capture_age_ms.push(nowMs - capturedTimestamp);
    if (Number.isFinite(polledTimestamp)) providerDiagnostic.provider_poll_age_ms.push(nowMs - polledTimestamp);
    if (Number.isFinite(priceTimestamp)) providerDiagnostic.price_timestamp_age_ms.push(nowMs - priceTimestamp);
    providerDiagnostics.set(providerKey, providerDiagnostic);
    const quote = {
      odds: row["odds"],
      bookmaker: value(row, "bookmaker"),
      provider: value(row, "provider"),
      phase: value(row, "phase"),
      suspended: Number(row["suspended"] ?? 0) === 1 || row["suspended"] === true,
      mapped_market: value(row, "mapped_market"),
      mapped_selection: value(row, "mapped_selection"),
      captured_at: value(row, "captured_at"),
      provider_polled_at: value(row, "provider_polled_at"),
      price_timestamp: value(row, "price_timestamp"),
    };
    let rejectedRow = false;
    const mark = (key: keyof typeof rejected) => {
      rejected[key] += 1;
      providerDiagnostic.rejected_by_reason[key] = (providerDiagnostic.rejected_by_reason[key] ?? 0) + 1;
      rejectedRow = true;
    };
    const ts = (v: string) => Date.parse(v);
    const ageCheck = (v: string, missing: keyof typeof rejected, stale: keyof typeof rejected, future: keyof typeof rejected) => {
      const t = ts(v);
      if (!Number.isFinite(t)) mark(missing);
      else if (t > nowMs) mark(future);
      else if (nowMs - t > 6 * 60 * 60 * 1000) mark(stale);
    };
    if (!quote.provider) mark("missing_provider");
    else if (/(tipsaudit|fair.?market|strikerapi)/i.test(quote.provider)) mark("excluded_provider");
    if (!quote.bookmaker || /^(unknown|n\/a|none|null)$/i.test(quote.bookmaker)) mark("missing_bookmaker");
    if (!Number.isFinite(Number(quote.odds)) || Number(quote.odds) <= 1) mark("invalid_odds");
    if (!["1X2", "DOUBLE_CHANCE", "GOALS"].includes(quote.mapped_market) || !quote.mapped_selection) mark("invalid_market_or_selection");
    if (quote.phase.toLowerCase() !== "prematch") mark("not_prematch");
    if (quote.suspended) mark("suspended");
    ageCheck(quote.captured_at, "missing_capture_timestamp", "stale_capture_timestamp", "future_capture_timestamp");
    ageCheck(quote.provider_polled_at, "missing_provider_poll_timestamp", "stale_provider_poll_timestamp", "future_provider_poll_timestamp");
    const priceTime = ts(quote.price_timestamp);
    if (!Number.isFinite(priceTime)) mark("missing_price_timestamp");
    else if (priceTime > nowMs) mark("future_price_timestamp");
    else if (quote.provider.toLowerCase() !== "oddspapi" && nowMs - priceTime > 6 * 60 * 60 * 1000) mark("stale_price_timestamp");
    if (rejectedRow || !isFreshConfirmedProviderQuote(quote, nowMs)) {
      if (!rejectedRow) {
        rejected.invalid_or_old_quote_other += 1;
        providerDiagnostic.rejected_by_reason.invalid_or_old_quote_other =
          (providerDiagnostic.rejected_by_reason.invalid_or_old_quote_other ?? 0) + 1;
      }
      continue;
    }
    freshRows.push(row);
    providerDiagnostic.accepted_rows += 1;
  }

  const providers = Object.fromEntries([...providerDiagnostics.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([provider, diagnostic]) => [provider, {
      rows_considered: diagnostic.rows_considered,
      accepted_rows: diagnostic.accepted_rows,
      rejected_by_reason: Object.fromEntries(Object.entries(diagnostic.rejected_by_reason)
        .sort(([left], [right]) => left.localeCompare(right))),
      capture_age: ageSummary(diagnostic.capture_age_ms),
      provider_poll_age: ageSummary(diagnostic.provider_poll_age_ms),
      price_timestamp_age: ageSummary(diagnostic.price_timestamp_age_ms),
      price_age_over_6h: diagnostic.price_timestamp_age_ms.filter(age => age > 6 * 60 * 60 * 1000).length,
      price_age_over_24h: diagnostic.price_timestamp_age_ms.filter(age => age > 24 * 60 * 60 * 1000).length,
    }]));

  const fixtures = new Set(freshRows.map(row => value(row, "match_id")));
  const books = new Set(freshRows.map(row => value(row, "bookmaker")));
  const providerFixtures = new Set(freshRows.map(row => value(row, "provider_fixture_id")));
  const tripletGroups = new Map<string, Set<string>>();
  for (const row of freshRows) {
    if (value(row, "mapped_market") !== "1X2") continue;
    const selection = value(row, "mapped_selection");
    if (!["1", "X", "2"].includes(selection)) continue;
    const key = [value(row, "match_id"), value(row, "provider"), value(row, "bookmaker")].join("|");
    const set = tripletGroups.get(key) ?? new Set<string>();
    set.add(selection);
    tripletGroups.set(key, set);
  }
  const completeTriplets = [...tripletGroups.values()].filter(set => set.size === 3).length;
  const completeTripletFixtures = new Set(
    [...tripletGroups.entries()].filter(([, set]) => set.size === 3).map(([key]) => key.split("|")[0]),
  );
  const gate = fixtures.size >= 3 && completeTriplets >= 3
    ? "PASS"
    : freshRows.length > 0
      ? "PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE"
      : "BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES";

  return {
    generated_at: new Date(nowMs).toISOString(),
    brussels_day: today,
    audit_window: {
      brussels_day: today,
      end_day_exclusive: endDayExclusive,
      timezone: "Europe/Brussels",
      horizon_days: 7,
    },
    source_database: "moneyball-provider-odds-db (ODDS binding)",
    source_table: "provider_odds JOIN matches",
    quote_freshness_policy: {
      max_age_minutes: 360,
      requires_capture_timestamp: true,
      requires_provider_poll_timestamp: true,
      price_timestamp_policy: "six-hour freshness except OddsPapi, which uses a non-future provider price timestamp, matching production validation",
      requires_named_bookmaker: true,
      requires_supported_mapped_market: true,
      requires_prematch_unsuspended_quote: true,
    },
    counts: {
      raw_joined_quote_rows: rows.length,
      global_scope_quote_rows_in_query: globalRows.length,
      global_distinct_fixtures_in_query: matchStatusCounts.size,
      global_scheduled_fixtures_today: scheduledTodayMatches.size,
      global_scheduled_fixtures_in_window: upcomingMatches.size,
      global_fixture_status_counts: Object.fromEntries(
        [...matchStatusCounts.entries()].reduce((counts, [, statuses]) => {
          for (const status of statuses) counts.set(status, (counts.get(status) ?? 0) + 1);
          return counts;
        }, new Map<string, number>()),
      ),
      rejected_global_fixture_counts: Object.fromEntries(
        Object.entries(rejectedFixtureCounts).map(([reason, ids]) => [reason, ids.size]),
      ),
      fresh_valid_quote_rows_in_window: freshRows.length,
      fresh_global_fixtures: fixtures.size,
      fresh_bookmakers: books.size,
      provider_fixture_ids: providerFixtures.size,
      complete_1x2_fixture_provider_bookmaker_triplets: completeTriplets,
      fixtures_with_complete_1x2_triplet: completeTripletFixtures.size,
    },
    observed_fresh_bookmakers: [...books].sort(),
    provider_diagnostics: providers,
    rejection_counts: rejected,
    gate,
    limitations: [
      "G4 is a point-in-time operational quote audit, not a profitability claim.",
      "The audit covers scheduled GLOBAL fixtures from today's Europe/Brussels date through the next six local calendar dates; a candidate still needs a fresh quote for its exact market and selection, plus probability and EV >= +3%.",
      "A complete 1X2 triplet is counted only when all three outcomes are fresh for the same fixture, provider and bookmaker.",
      "Historical public OpenFootball rows are not paired with present-day quotes and are never settlement eligible.",
    ],
  };
}

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) throw new Error("Usage: bun run scripts/d1/global-prematch-odds-audit.ts <wrangler-json>");
  const payload = JSON.parse(await readFile(inputPath, "utf8")) as unknown;
  const rows = extractRows(payload);
  const report = auditGlobalPrematchQuotes(rows);
  console.log(JSON.stringify(report, null, 2));
  if (report.gate !== "PASS") console.warn("G4_DATA_GATE_BLOCKED: audit completed successfully, but fresh production GLOBAL odds are not sufficient for coupons.");
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : "GLOBAL_G4_AUDIT_FAILED");
  process.exitCode = 1;
});
