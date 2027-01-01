import type { D1DatabaseBinding } from "./d1-auth";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "./d1-odds-match-mirror";
import { stableOddsQuoteId } from "./d1-odds-identity";
import { readGlobalOwnerHistoryRows, deduplicateGlobalOwnerG3Targets, splitGlobalOwnerHistoryChronologically, isEligibleGlobalOwnerHistoryRow, type GlobalOwnerHistoryInput } from "./d1-global-owner-history-benchmark";
import { normalizeTeamName, teamNamesMatch } from "./api-football-team-matching";
import { fetchOddsRelayJson, oddsRelayNextCursor, oddsRelayRows, summarizeOddsRelayRegions, summarizeOddsRelaySports } from "./d1-oddsrelay";

export const ODDSRELAY_G3_HISTORY_START_DAY = "2026-11-16";
export const ODDSRELAY_G3_TOKEN_RESERVE = 2500;
export const ODDSRELAY_G3_MAX_STEP_TOKEN_SPEND = 1000;
export const ODDSRELAY_G3_MAX_PAGES_PER_STEP = 6;
export const ODDSRELAY_G3_PAGE_LIMIT = 50;
export const ODDSRELAY_G3_DATASET_PREFIX = "oddsrelay_g3_history_v1:";
export const ODDSRELAY_G3_PLAN_VERSION = 6;

export interface OddsRelayG3Target {
  id: string;
  owner_id: string;
  external_id: string;
  source: string;
  country: string;
  competition: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  /** Competition keys from /v2/sports; these are not historical sport_key values. */
  competition_keys?: string[];
  /** Actual sport_key values learned from /v2/events/state. */
  sport_keys: string[];
  /** Stable IDs and merged predecessors from the free event-state feed. */
  provider_event_ids?: string[];
}

interface OddsRelayG3Job {
  region: string;
  date: string;
  /** True when this is the second-pass global bookmaker feed for a local-region target. */
  is_fallback?: boolean;
  /** Set once the fallback target list has been filtered against local complete triplets. */
  fallback_targets_filtered?: boolean;
  sport_keys: string[];
  targets: OddsRelayG3Target[];
  cursor: string | null;
  complete: boolean;
  pages: number;
}

interface OddsRelayG3Plan {
  version: 6;
  owner_id: string;
  created_at: string;
  updated_at: string;
  phase: "import" | "complete";
  archive_from: string;
  archive_to: string;
  history_rows_total: number;
  validation_targets_total: number;
  holdout_targets_total: number;
  eligible_targets_total: number;
  targets_with_sport_keys: number;
  targets_unmapped: number;
  global_fallback_targets_total: number;
  local_pages_replayed_for_parser_fix?: boolean;
  jobs: OddsRelayG3Job[];
  job_cursor: number;
  targets_with_quotes: string[];
  targets_with_complete_triplets: string[];
  stats: {
    quote_requests: number;
    priced_requests: number;
    tokens_spent: number;
    tokens_remaining: number | null;
    pages_fetched: number;
    events_seen: number;
    events_matched: number;
    unmatched_events: number;
    ambiguous_events: number;
    closing_events_with_id: number;
    closing_events_with_event_id_alias: number;
    closing_events_with_sport_key: number;
    closing_events_matching_provider_event_id: number;
    closing_events_matching_id_and_sport_key: number;
    closing_events_matching_id_sport_and_teams: number;
    closing_events_matching_full_identity: number;
    closing_market_diagnostics: OddsRelayG3ClosingMarketDiagnostics;
    quotes_saved: number;
    complete_bookmaker_triplets: number;
    invalid_closing_markets: number;
    provider_errors: number;
    discovery_requests: number;
    discovery_events_seen: number;
    discovery_target_links: number;
    discovery_window_splits: number;
    global_fallback_targets_mapped: number;
    global_fallback_events_seen: number;
  };
  last_step_at: string | null;
  last_step_reason: string | null;
}

type JsonRecord = Record<string, unknown>;

function object(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalized(value: unknown): string {
  return normalizeTeamName(value).replace(/\s+/g, " ").trim();
}

function regionSlug(value: unknown): string {
  return normalized(value).replace(/\s+/g, "_");
}

const GLOBAL_EXCLUDED_COUNTRIES = new Set([
  "albania", "andorra", "armenia", "austria", "azerbaijan", "belarus",
  "belgium", "bosnia and herzegovina", "bulgaria", "croatia", "cyprus",
  "czechia", "czech republic", "denmark", "england", "estonia", "faroe islands",
  "finland", "france", "georgia", "germany", "gibraltar", "greece", "hungary",
  "iceland", "ireland", "isle of man", "italy", "kosovo", "latvia",
  "liechtenstein", "lithuania", "luxembourg", "malta", "moldova", "monaco",
  "montenegro", "netherlands", "north macedonia", "northern ireland", "norway",
  "poland", "portugal", "romania", "russia", "san marino", "scotland",
  "serbia", "slovakia", "slovenia", "spain", "sweden", "switzerland",
  "turkey", "ukraine", "united kingdom", "vatican city", "wales", "egypt",
]);

const COUNTRY_REGION: Record<string, string> = {
  "ghana": "gh",
  "south africa": "za",
  "nigeria": "ng",
  "kenya": "ke",
  "tanzania": "tz",
  "united republic of tanzania": "tz",
  "uganda": "ug",
  "zambia": "zm",
  "mozambique": "mz",
  "cameroon": "cm",
  "rwanda": "rw",
  "senegal": "sn",
  "democratic republic of the congo": "cd",
  "dr congo": "cd",
  "congo dr": "cd",
  "ivory coast": "ci",
  "cote d ivoire": "ci",
  "cote divoire": "ci",
  "malawi": "mw",
  "australia": "au",
  "canada": "ca",
  "united states": "us",
  "usa": "us",
  "new zealand": "nz",
};

export function getOddsRelayG3TargetRegionAssignment(
  country: unknown,
  allowedRegions: readonly string[],
): { primary_region: string | null; use_global_fallback: boolean } {
  const resolved = resolveOddsRelayG3Region(country, allowedRegions);
  if (!resolved) return { primary_region: null, use_global_fallback: false };
  if (resolved === "global") {
    return { primary_region: null, use_global_fallback: allowedRegions.includes("global") };
  }
  return {
    primary_region: resolved,
    use_global_fallback: allowedRegions.includes("global"),
  };
}

export function resolveOddsRelayG3Region(country: unknown, allowedRegions: readonly string[]): string | null {
  const key = normalized(country);
  // GLOBAL must never fall back to the provider's global bucket for Europe
  // or Egypt: those fixtures belong to the separate EUROPA/excluded scope.
  if (GLOBAL_EXCLUDED_COUNTRIES.has(key)) return null;
  const preferred = COUNTRY_REGION[key];
  if (preferred && allowedRegions.includes(preferred)) return preferred;
  // Do not silently route a country to an unrelated regional feed. The global
  // region is an explicit fallback and the event still needs exact team/time/sport-key matching.
  return allowedRegions.includes("global") ? "global" : null;
}

function competitionTokens(value: unknown): string[] {
  return normalized(value).split(" ").filter(token =>
    token.length > 1 && !["the", "of", "and", "football", "soccer"].includes(token),
  );
}

export function matchOddsRelayG3SportKeys(
  target: Pick<OddsRelayG3Target, "country" | "competition">,
  catalog: Array<{ key: string; title: string; group: string }>,
  region: string,
): string[] {
  const competition = competitionTokens(target.competition);
  if (!competition.length) return [];
  const countryTokens = competitionTokens(target.country);
  const matches = catalog.filter(item => {
    if (!item.key.startsWith("soccer")) return false;
    const searchable = normalized(item.key.replace(/_/g, " ") + " " + item.title + " " + item.group);
    const allCompetitionTokensPresent = competition.every(token => searchable.includes(token));
    if (!allCompetitionTokensPresent) return false;
    if (region !== "global") return true;
    // In the global catalogue require the country or its official code to occur
    // in the sport key/title/group; competition-name-only matching is too broad.
    const countryInRecord = countryTokens.some(token => searchable.includes(token));
    const code = COUNTRY_REGION[normalized(target.country)];
    return countryInRecord || Boolean(code && item.key.includes("_" + code + "_"));
  });
  return [...new Set(matches.map(item => item.key))].sort().slice(0, 8);
}

const ODDSRELAY_G3_DAY_MS = 24 * 60 * 60 * 1000;
const ODDSRELAY_G3_STATE_WINDOW_DAYS = 7;

function addUtcDays(day: string, days: number): string {
  const ms = Date.parse(day + "T00:00:00.000Z");
  if (!Number.isFinite(ms)) throw new Error("ODDSRELAY_G3_INVALID_DISCOVERY_DAY");
  return new Date(ms + days * ODDSRELAY_G3_DAY_MS).toISOString().slice(0, 10);
}

/** Align any target date to a seven-day historical event-state snapshot. */
export function getOddsRelayG3EventStateWindow(
  targetDay: string,
  archiveFloor = ODDSRELAY_G3_HISTORY_START_DAY,
  archiveTo = targetDay,
): { from: string; to: string } {
  const targetMs = Date.parse(targetDay + "T00:00:00.000Z");
  const floorMs = Date.parse(archiveFloor + "T00:00:00.000Z");
  const ceilingMs = Date.parse(archiveTo + "T00:00:00.000Z");
  if (!Number.isFinite(targetMs) || !Number.isFinite(floorMs) ||
      !Number.isFinite(ceilingMs) || targetMs < floorMs || targetMs > ceilingMs) {
    throw new Error("ODDSRELAY_G3_DISCOVERY_DAY_OUTSIDE_ARCHIVE");
  }
  const elapsedDays = Math.floor((targetMs - floorMs) / ODDSRELAY_G3_DAY_MS);
  const windowOffset = Math.floor(elapsedDays / ODDSRELAY_G3_STATE_WINDOW_DAYS) *
    ODDSRELAY_G3_STATE_WINDOW_DAYS;
  const from = addUtcDays(archiveFloor, windowOffset);
  const naturalTo = addUtcDays(from, ODDSRELAY_G3_STATE_WINDOW_DAYS - 1);
  const to = naturalTo < archiveTo ? naturalTo : archiveTo;
  return { from, to };
}

export function buildOddsRelayEventStateParams(
  region: string,
  fromDay: string,
  toDay: string,
): URLSearchParams {
  const fromMs = Date.parse(fromDay + "T00:00:00.000Z");
  const toMs = Date.parse(toDay + "T00:00:00.000Z");
  const days = Number.isFinite(fromMs) && Number.isFinite(toMs)
    ? Math.floor((toMs - fromMs) / ODDSRELAY_G3_DAY_MS) + 1
    : 0;
  if (days < 1 || days > ODDSRELAY_G3_STATE_WINDOW_DAYS) {
    throw new Error("ODDSRELAY_G3_EVENT_STATE_WINDOW_MUST_BE_1_TO_7_DAYS");
  }
  return new URLSearchParams({
    region,
    // The historical guide's state-list workflow uses soccer/league
    // filtering; keep all football keys, then filter competition_key locally.
    sports: "soccer",
    states: "started,merged",
    commenceTimeFrom: fromDay + "T00:00:00.000Z",
    commenceTimeTo: toDay + "T23:59:59.999Z",
  });
}

/**
 * Split an overfull event-state date range without dropping any UTC day.
 * Returns null for a one-day range, where pagination must be resumed/fail
 * explicitly rather than silently truncating results.
 */
export function splitOddsRelayG3EventStateWindow(
  fromDay: string,
  toDay: string,
): { left: { from: string; to: string }; right: { from: string; to: string } } | null {
  const fromMs = Date.parse(fromDay + "T00:00:00.000Z");
  const toMs = Date.parse(toDay + "T00:00:00.000Z");
  const dayCount = Number.isFinite(fromMs) && Number.isFinite(toMs)
    ? Math.floor((toMs - fromMs) / ODDSRELAY_G3_DAY_MS) + 1
    : 0;
  if (dayCount <= 1 || dayCount > ODDSRELAY_G3_STATE_WINDOW_DAYS) return null;
  const leftDays = Math.floor(dayCount / 2);
  const leftTo = addUtcDays(fromDay, leftDays - 1);
  const rightFrom = addUtcDays(leftTo, 1);
  return {
    left: { from: fromDay, to: leftTo },
    right: { from: rightFrom, to: toDay },
  };
}

export function oddsRelayEventStateMatchesG3Target(
  event: unknown,
  target: OddsRelayG3Target,
  competitionKeys: readonly string[],
  toleranceMs = 4 * 60 * 60 * 1000,
): boolean {
  const row = object(event);
  if (!row) return false;
  const competitionKey = String(row["competition_key"] ?? "").trim();
  if (!competitionKey || !competitionKeys.includes(competitionKey)) return false;
  if (!teamNamesMatch(target.home_team, row["home_team"]) ||
      !teamNamesMatch(target.away_team, row["away_team"])) return false;
  const eventKickoff = Date.parse(String(row["commence_time"] ?? ""));
  const targetKickoff = Date.parse(target.kickoff_at);
  return Number.isFinite(eventKickoff) && Number.isFinite(targetKickoff) &&
    Math.abs(eventKickoff - targetKickoff) <= toleranceMs;
}

/**
 * The Global board is a separate bookmaker pool. Its event-state records can
 * use a shared sport key rather than a country-specific competition key, so
 * identify the target using the exact ordered teams and kickoff plus all
 * meaningful competition tokens present in the event metadata.
 */
export function oddsRelayGlobalFallbackEventStateMatchesG3Target(
  event: unknown,
  target: OddsRelayG3Target,
  toleranceMs = 4 * 60 * 60 * 1000,
): boolean {
  const row = object(event);
  if (!row) return false;
  const sportKey = String(row["sport_key"] ?? "").trim();
  if (!sportKey.startsWith("soccer")) return false;
  if (!teamNamesMatch(target.home_team, row["home_team"]) ||
      !teamNamesMatch(target.away_team, row["away_team"])) return false;

  // competition_key is the authoritative identity when it is detailed,
  // but OddsRelay may publish a shorter key and a richer human league title.
  // Combine explicit competition fields as one event identity; never include
  // sport_key here because it may describe a wider umbrella competition.
  const competitionKey = String(row["competition_key"] ?? "").trim();
  const competitionText = normalized([
    competitionKey.replace(/_/g, " "),
    row["sport_title"], row["competition"], row["competition_title"],
    row["league"], row["league_name"], row["group"],
  ].filter(value => value != null && String(value).trim()).join(" "));
  const tokens = competitionTokens(target.competition);
  if (!tokens.length || !tokens.every(token => competitionText.includes(token))) return false;

  const targetCountry = normalized(target.country);
  const eventCountry = normalized(row["country"] ?? row["country_name"]);
  if (eventCountry && targetCountry && eventCountry !== targetCountry) {
    const targetCode = COUNTRY_REGION[targetCountry];
    const targetCountryTokens = competitionTokens(target.country);
    const sameCountryEvidence = targetCountryTokens.some(token => competitionText.includes(token)) ||
      Boolean(targetCode && competitionText.includes(targetCode));
    if (!sameCountryEvidence) return false;
  }

  const eventKickoff = Date.parse(String(row["commence_time"] ?? ""));
  const targetKickoff = Date.parse(target.kickoff_at);
  return Number.isFinite(eventKickoff) && Number.isFinite(targetKickoff) &&
    Math.abs(eventKickoff - targetKickoff) <= toleranceMs;
}

export function filterOddsRelayGlobalFallbackTargets(
  targets: readonly OddsRelayG3Target[],
  targetsWithCompleteTriplets: readonly string[],
): OddsRelayG3Target[] {
  const covered = new Set(targetsWithCompleteTriplets);
  return targets.filter(target => !covered.has(target.id));
}

export function oddsRelayEventMatchesG3Target(
  event: unknown,
  target: OddsRelayG3Target,
  allowedSportKeys: readonly string[],
  toleranceMs = 4 * 60 * 60 * 1000,
): boolean {
  const row = object(event);
  if (!row) return false;
  const sportKey = String(row["sport_key"] ?? "").trim();
  if (!allowedSportKeys.includes(sportKey)) return false;
  const providerIds = new Set<string>([
    String(row["id"] ?? "").trim(),
    ...array(row["previous_ids"]).map(value => String(value ?? "").trim()),
  ].filter(Boolean));
  if (target.provider_event_ids?.length &&
      !target.provider_event_ids.some(id => providerIds.has(id))) return false;
  if (!teamNamesMatch(target.home_team, row["home_team"]) ||
      !teamNamesMatch(target.away_team, row["away_team"])) return false;
  const eventKickoff = Date.parse(String(row["commence_time"] ?? ""));
  const targetKickoff = Date.parse(target.kickoff_at);
  return Number.isFinite(eventKickoff) && Number.isFinite(targetKickoff) &&
    Math.abs(eventKickoff - targetKickoff) <= toleranceMs;
}

export interface OddsRelayG3ClosingIdentityDiagnostics {
  events_with_id: number;
  events_with_event_id_alias: number;
  events_with_sport_key: number;
  matching_provider_event_id: number;
  matching_id_and_sport_key: number;
  matching_id_sport_and_teams: number;
  matching_full_identity: number;
}

/**
 * Explain which exact identity predicate prevents a historical closing row
 * from linking to an owner target. This emits aggregate counts only.
 */
export function diagnoseOddsRelayG3ClosingEventMatches(
  events: unknown[],
  targets: OddsRelayG3Target[],
  toleranceMs = 4 * 60 * 60 * 1000,
): OddsRelayG3ClosingIdentityDiagnostics {
  const result: OddsRelayG3ClosingIdentityDiagnostics = {
    events_with_id: 0,
    events_with_event_id_alias: 0,
    events_with_sport_key: 0,
    matching_provider_event_id: 0,
    matching_id_and_sport_key: 0,
    matching_id_sport_and_teams: 0,
    matching_full_identity: 0,
  };
  for (const raw of events) {
    const event = object(raw);
    if (!event) continue;
    const eventId = String(event["id"] ?? "").trim();
    const eventIdAlias = String(event["event_id"] ?? "").trim();
    const sportKey = String(event["sport_key"] ?? "").trim();
    if (eventId) result.events_with_id++;
    else if (eventIdAlias) result.events_with_event_id_alias++;
    if (sportKey) result.events_with_sport_key++;

    const ids = new Set([
      eventId,
      ...array(event["previous_ids"]).map(value => String(value ?? "").trim()),
    ].filter(Boolean));
    const idTargets = targets.filter(target =>
      (target.provider_event_ids ?? []).some(id => ids.has(id)),
    );
    if (!idTargets.length) continue;
    result.matching_provider_event_id++;

    const sportTargets = idTargets.filter(target => target.sport_keys.includes(sportKey));
    if (!sportTargets.length) continue;
    result.matching_id_and_sport_key++;

    const teamTargets = sportTargets.filter(target =>
      teamNamesMatch(target.home_team, event["home_team"]) &&
      teamNamesMatch(target.away_team, event["away_team"]),
    );
    if (!teamTargets.length) continue;
    result.matching_id_sport_and_teams++;

    const eventKickoff = Date.parse(String(event["commence_time"] ?? ""));
    if (!Number.isFinite(eventKickoff)) continue;
    const timeTargets = teamTargets.filter(target => {
      const targetKickoff = Date.parse(target.kickoff_at);
      return Number.isFinite(targetKickoff) &&
        Math.abs(targetKickoff - eventKickoff) <= toleranceMs;
    });
    if (timeTargets.length) result.matching_full_identity++;
  }
  return result;
}

export interface OddsRelayG3ClosingQuote {
  target_id: string;
  event_id: string;
  sport_key: string;
  provider_commence_time: string;
  bookmaker: string;
  bookmaker_key: string;
  market_key: string;
  selection: "1" | "X" | "2";
  selection_label: string;
  odds: number;
  close_at: string;
  first_seen: string;
  closing_batch_id: string;
}

export interface OddsRelayG3ClosingParseResult {
  matched_targets: string[];
  ambiguous_events: number;
  unmatched_events: number;
  invalid_markets: number;
  complete_triplets: number;
  quotes: OddsRelayG3ClosingQuote[];
}

function selectionForOddsRelayOutcome(name: unknown, target: OddsRelayG3Target): "1" | "X" | "2" | null {
  const label = normalized(name);
  if (!label) return null;
  if (["draw", "the draw", "tie", "x"].includes(label)) return "X";
  if (["home", "home win", "1"].includes(label) || teamNamesMatch(name, target.home_team)) return "1";
  if (["away", "away win", "2"].includes(label) || teamNamesMatch(name, target.away_team)) return "2";
  return null;
}

export interface OddsRelayG3ClosingMarketDiagnostics {
  events_with_bookmakers: number;
  bookmakers_seen: number;
  bookmakers_with_provider_key: number;
  bookmakers_with_title: number;
  bookmakers_with_derived_key: number;
  bookmakers_without_usable_identity: number;
  bookmakers_with_h2h: number;
  h2h_markets_seen: number;
  outcomes_seen: number;
  outcomes_with_recognized_selection: number;
  outcomes_with_valid_price: number;
  outcomes_with_valid_close_at: number;
  outcomes_with_valid_first_seen: number;
  outcomes_with_all_valid_fields: number;
  h2h_markets_with_all_1x2_selections: number;
  h2h_markets_with_complete_timed_triplets: number;
  h2h_markets_missing_selection: number;
  h2h_markets_duplicate_selection: number;
  h2h_markets_invalid_price: number;
  h2h_markets_invalid_close_at: number;
  h2h_markets_invalid_first_seen: number;
  h2h_markets_close_after_kickoff: number;
  h2h_markets_first_seen_after_kickoff: number;
  h2h_markets_timestamp_spread: number;
}

/**
 * Aggregate-only diagnosis for events that already pass the exact provider
 * event id, sport key, ordered team pair and kickoff identity checks.
 * No bookmaker names, event IDs, prices or raw payloads are returned.
 */
export function diagnoseOddsRelayG3ClosingMarkets(
  events: unknown[],
  targets: OddsRelayG3Target[],
): OddsRelayG3ClosingMarketDiagnostics {
  const d: OddsRelayG3ClosingMarketDiagnostics = {
    events_with_bookmakers: 0,
    bookmakers_seen: 0,
    bookmakers_with_provider_key: 0,
    bookmakers_with_title: 0,
    bookmakers_with_derived_key: 0,
    bookmakers_without_usable_identity: 0,
    bookmakers_with_h2h: 0,
    h2h_markets_seen: 0,
    outcomes_seen: 0,
    outcomes_with_recognized_selection: 0,
    outcomes_with_valid_price: 0,
    outcomes_with_valid_close_at: 0,
    outcomes_with_valid_first_seen: 0,
    outcomes_with_all_valid_fields: 0,
    h2h_markets_with_all_1x2_selections: 0,
    h2h_markets_with_complete_timed_triplets: 0,
    h2h_markets_missing_selection: 0,
    h2h_markets_duplicate_selection: 0,
    h2h_markets_invalid_price: 0,
    h2h_markets_invalid_close_at: 0,
    h2h_markets_invalid_first_seen: 0,
    h2h_markets_close_after_kickoff: 0,
    h2h_markets_first_seen_after_kickoff: 0,
    h2h_markets_timestamp_spread: 0,
  };

  for (const rawEvent of events) {
    const event = object(rawEvent);
    if (!event) continue;
    const candidates = targets.filter(target =>
      oddsRelayEventMatchesG3Target(event, target, target.sport_keys),
    );
    const distinct = [...new Map(candidates.map(target => [target.id, target])).values()];
    if (distinct.length !== 1) continue;

    const target = distinct[0]!;
    const bookmakers = array(event["bookmakers"]);
    if (bookmakers.length) d.events_with_bookmakers++;
    for (const rawBookmaker of bookmakers) {
      const bookmaker = object(rawBookmaker);
      if (!bookmaker) continue;
      d.bookmakers_seen++;
      const rawBookmakerKey = String(
        bookmaker["key"] ?? bookmaker["bookmaker_key"] ?? bookmaker["id"] ?? "",
      ).trim();
      const rawBookmakerTitle = String(
        bookmaker["title"] ?? bookmaker["bookmaker_title"] ??
        bookmaker["name"] ?? bookmaker["bookmaker_name"] ?? "",
      ).trim();
      if (rawBookmakerKey) d.bookmakers_with_provider_key++;
      if (rawBookmakerTitle) d.bookmakers_with_title++;
      if (!rawBookmakerKey && rawBookmakerTitle) d.bookmakers_with_derived_key++;
      if (!rawBookmakerKey && !rawBookmakerTitle) d.bookmakers_without_usable_identity++;
      const h2hMarkets = array(bookmaker["markets"]).filter(rawMarket => {
        const market = object(rawMarket);
        return market && String(market["key"] ?? "").trim().toLowerCase() === "h2h";
      });
      if (h2hMarkets.length) d.bookmakers_with_h2h++;
      for (const rawMarket of h2hMarkets) {
        const market = object(rawMarket);
        if (!market) continue;
        d.h2h_markets_seen++;
        const outcomes = array(market["outcomes"]);
        d.outcomes_seen += outcomes.length;
        const mapped = new Map<string, { closeAt: number }>();
        let duplicate = false;
        let invalidPrice = false;
        let invalidCloseAt = false;
        let invalidFirstSeen = false;
        let closeAfterKickoff = false;
        let firstSeenAfterKickoff = false;
        const targetKickoff = Date.parse(target.kickoff_at);
        const providerKickoff = Date.parse(String(event["commence_time"] ?? ""));
        const evidenceKickoff = Math.min(targetKickoff, providerKickoff);

        for (const rawOutcome of outcomes) {
          const outcome = object(rawOutcome);
          if (!outcome) continue;
          const selection = selectionForOddsRelayOutcome(outcome["name"], target);
          if (!selection) continue;
          d.outcomes_with_recognized_selection++;
          if (mapped.has(selection)) duplicate = true;

          const odds = Number(outcome["close_price"]);
          const priceValid = Number.isFinite(odds) && odds > 1 && odds <= 1000;
          if (priceValid) d.outcomes_with_valid_price++;
          else invalidPrice = true;

          const closeMs = Date.parse(String(outcome["close_at"] ?? ""));
          const closeValid = Number.isFinite(closeMs);
          if (closeValid) d.outcomes_with_valid_close_at++;
          else invalidCloseAt = true;

          const firstSeenMs = Date.parse(String(outcome["first_seen"] ?? ""));
          const firstSeenValid = Number.isFinite(firstSeenMs);
          if (firstSeenValid) d.outcomes_with_valid_first_seen++;
          else invalidFirstSeen = true;

          if (Number.isFinite(evidenceKickoff) && closeValid && closeMs >= evidenceKickoff) {
            closeAfterKickoff = true;
          }
          if (Number.isFinite(evidenceKickoff) && firstSeenValid && firstSeenMs > evidenceKickoff) {
            firstSeenAfterKickoff = true;
          }

          if (priceValid && closeValid && firstSeenValid &&
              Number.isFinite(evidenceKickoff) && closeMs < evidenceKickoff &&
              firstSeenMs <= evidenceKickoff) {
            d.outcomes_with_all_valid_fields++;
            if (!mapped.has(selection)) mapped.set(selection, { closeAt: closeMs });
          }
        }

        const completeSelections = ["1", "X", "2"].every(selection => mapped.has(selection));
        if (completeSelections) d.h2h_markets_with_all_1x2_selections++;
        else d.h2h_markets_missing_selection++;
        if (duplicate) d.h2h_markets_duplicate_selection++;
        if (invalidPrice) d.h2h_markets_invalid_price++;
        if (invalidCloseAt) d.h2h_markets_invalid_close_at++;
        if (invalidFirstSeen) d.h2h_markets_invalid_first_seen++;
        if (closeAfterKickoff) d.h2h_markets_close_after_kickoff++;
        if (firstSeenAfterKickoff) d.h2h_markets_first_seen_after_kickoff++;

        if (completeSelections && !duplicate && !invalidPrice && !invalidCloseAt &&
            !invalidFirstSeen && !closeAfterKickoff && !firstSeenAfterKickoff) {
          const closeTimes = [...mapped.values()].map(item => item.closeAt);
          if (Math.max(...closeTimes) - Math.min(...closeTimes) > 60 * 60 * 1000) {
            d.h2h_markets_timestamp_spread++;
          } else {
            d.h2h_markets_with_complete_timed_triplets++;
          }
        }
      }
    }
  }
  return d;
}

function minIso(values: string[]): string | null {
  const timestamps = values.map(value => Date.parse(value)).filter(Number.isFinite);
  return timestamps.length ? new Date(Math.min(...timestamps)).toISOString() : null;
}

/** Parse only a complete, source-timestamped bookmaker closing 1X2 triplet. */
export function parseOddsRelayG3ClosingEvents(
  events: unknown[],
  targets: OddsRelayG3Target[],
): OddsRelayG3ClosingParseResult {
  const result: OddsRelayG3ClosingParseResult = {
    matched_targets: [],
    ambiguous_events: 0,
    unmatched_events: 0,
    invalid_markets: 0,
    complete_triplets: 0,
    quotes: [],
  };
  const matchedIds = new Set<string>();
  for (const rawEvent of events) {
    const event = object(rawEvent);
    if (!event) continue;
    const candidates = targets.filter(target =>
      oddsRelayEventMatchesG3Target(event, target, target.sport_keys),
    );
    const distinctCandidates = [...new Map(candidates.map(target => [target.id, target])).values()];
    if (distinctCandidates.length !== 1) {
      if (distinctCandidates.length > 1) result.ambiguous_events++;
      else result.unmatched_events++;
      continue;
    }
    const target = distinctCandidates[0]!;
    const eventId = String(event["id"] ?? "").trim();
    const sportKey = String(event["sport_key"] ?? "").trim();
    const kickoff = Date.parse(target.kickoff_at);
    const providerKickoff = Date.parse(String(event["commence_time"] ?? ""));
    if (!eventId || !sportKey || !Number.isFinite(kickoff) || !Number.isFinite(providerKickoff)) {
      result.unmatched_events++;
      continue;
    }

    let eventHasTriplet = false;
    for (const bookmakerRaw of array(event["bookmakers"])) {
      const bookmaker = object(bookmakerRaw);
      if (!bookmaker) continue;
      const rawBookmakerKey = String(
        bookmaker["key"] ?? bookmaker["bookmaker_key"] ?? bookmaker["id"] ?? "",
      ).trim();
      const bookmakerTitle = String(
        bookmaker["title"] ?? bookmaker["bookmaker_title"] ??
        bookmaker["name"] ?? bookmaker["bookmaker_name"] ?? rawBookmakerKey,
      ).trim();
      // Some historical Global/region rows carry the real bookmaker name
      // but omit its key. Derive a stable key from that provider-owned name;
      // never invent a provider or accept an outcome with no bookmaker ID/name.
      const bookmakerKey = rawBookmakerKey || (bookmakerTitle ? regionSlug(bookmakerTitle) : "");
      if (!bookmakerKey || !bookmakerTitle) continue;
      for (const marketRaw of array(bookmaker["markets"])) {
        const market = object(marketRaw);
        if (!market || String(market["key"] ?? "").trim().toLowerCase() !== "h2h") continue;
        const mapped = new Map<string, { label: string; odds: number; closeAt: string; firstSeen: string }>();
        let ambiguousSelection = false;
        for (const outcomeRaw of array(market["outcomes"])) {
          const outcome = object(outcomeRaw);
          if (!outcome) continue;
          const selection = selectionForOddsRelayOutcome(outcome["name"], target);
          if (!selection) continue;
          if (mapped.has(selection)) {
            ambiguousSelection = true;
            break;
          }
          const odds = Number(outcome["close_price"]);
          const closeAt = String(outcome["close_at"] ?? "").trim();
          const firstSeen = String(outcome["first_seen"] ?? "").trim();
          const closeMs = Date.parse(closeAt);
          const firstSeenMs = Date.parse(firstSeen);
          // Closing must be before both the provider's recorded kickoff and
          // the verified owner-history target kickoff; never admit an in-play
          // or cross-provider time-skewed price.
          const evidenceKickoff = Math.min(kickoff, providerKickoff);
          if (!Number.isFinite(odds) || odds <= 1 || odds > 1000 ||
              !Number.isFinite(closeMs) || closeMs >= evidenceKickoff ||
              !Number.isFinite(firstSeenMs) || firstSeenMs > evidenceKickoff) {
            ambiguousSelection = true;
            break;
          }
          mapped.set(selection, {
            label: String(outcome["name"] ?? selection),
            odds,
            closeAt: new Date(closeMs).toISOString(),
            firstSeen: new Date(firstSeenMs).toISOString(),
          });
        }
        const one = mapped.get("1");
        const draw = mapped.get("X");
        const two = mapped.get("2");
        if (ambiguousSelection || mapped.size !== 3 || !one || !draw || !two) {
          result.invalid_markets++;
          continue;
        }
        const closeTimes = [one, draw, two].map(item => Date.parse(item.closeAt));
        if (Math.max(...closeTimes) - Math.min(...closeTimes) > 60 * 60 * 1000) {
          result.invalid_markets++;
          continue;
        }
        const firstSeen = minIso([one.firstSeen, draw.firstSeen, two.firstSeen]);
        if (!firstSeen) {
          result.invalid_markets++;
          continue;
        }
        const batchId = [
          eventId,
          firstSeen,
          bookmakerKey,
          String(market["key"] ?? "h2h"),
        ].join("|");
        for (const [selection, quote] of [["1", one], ["X", draw], ["2", two]] as const) {
          result.quotes.push({
            target_id: target.id,
            event_id: eventId,
            sport_key: sportKey,
            provider_commence_time: new Date(providerKickoff).toISOString(),
            bookmaker: bookmakerTitle,
            bookmaker_key: bookmakerKey,
            market_key: String(market["key"] ?? "h2h"),
            selection,
            selection_label: quote.label,
            odds: quote.odds,
            close_at: quote.closeAt,
            first_seen: firstSeen,
            closing_batch_id: batchId,
          });
        }
        eventHasTriplet = true;
        result.complete_triplets++;
      }
    }
    if (eventHasTriplet) matchedIds.add(target.id);
    else result.invalid_markets++;
  }
  result.matched_targets = [...matchedIds];
  return result;
}

function utcDayBefore(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);
}

function dataset(ownerId: string): string {
  return ODDSRELAY_G3_DATASET_PREFIX + ownerId;
}

const ODDSRELAY_G3_IMPORT_LEASE_PREFIX = "oddsrelay_g3_import_lease_v1:";
export const ODDSRELAY_G3_IMPORT_LEASE_MS = 10 * 60 * 1000;

export async function withOddsRelayG3ImportLease<T>(
  db: D1DatabaseBinding,
  ownerId: string,
  operation: () => Promise<T>,
  now = new Date(),
): Promise<{ acquired: true; value: T } | { acquired: false; lease_until: string }> {
  const safeOwner = String(ownerId ?? "").trim();
  if (!safeOwner) throw new Error("ODDSRELAY_G3_LEASE_OWNER_REQUIRED");
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) throw new Error("ODDSRELAY_G3_LEASE_INVALID_TIME");
  const nowIso = now.toISOString();
  const leaseUntil = new Date(nowMs + ODDSRELAY_G3_IMPORT_LEASE_MS).toISOString();
  const leaseToken = crypto.randomUUID();
  const datasetKey = ODDSRELAY_G3_IMPORT_LEASE_PREFIX + safeOwner;
  const leasePayload = JSON.stringify({
    owner_id: safeOwner,
    lease_token: leaseToken,
    lease_until: leaseUntil,
  });
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
    "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status=excluded.status," +
    "updated_at=excluded.updated_at WHERE COALESCE(json_extract(moneyball_import_state.last_id,'$.lease_until'),'')<=?",
  ).bind(datasetKey, leasePayload, 0, 1, "running", nowIso, nowIso).run();
  if (!result.success) throw new Error("ODDSRELAY_G3_LEASE_ACQUIRE_FAILED");
  if (Number(result.meta?.changes ?? 0) !== 1) {
    return { acquired: false, lease_until: leaseUntil };
  }
  try {
    return { acquired: true, value: await operation() };
  } finally {
    const releasedAt = new Date().toISOString();
    const releasedPayload = JSON.stringify({
      owner_id: safeOwner,
      lease_token: null,
      lease_until: new Date(0).toISOString(),
    });
    const released = await db.prepare(
      "UPDATE moneyball_import_state SET last_id=?,status='idle',updated_at=? " +
      "WHERE dataset=? AND json_extract(last_id,'$.lease_token')=?",
    ).bind(releasedPayload, releasedAt, datasetKey, leaseToken).run();
    if (!released.success) {
      console.error("[moneyball-oddsrelay-g3-lease] release failed", "ODDSRELAY_G3_LEASE_RELEASE_FAILED");
    }
  }
}

export function isCurrentOddsRelayG3Plan(plan: unknown, ownerId: string): boolean {
  const row = object(plan);
  return row?.["version"] === ODDSRELAY_G3_PLAN_VERSION && row["owner_id"] === ownerId;
}

async function readPlan(db: D1DatabaseBinding, ownerId: string): Promise<OddsRelayG3Plan | null> {
  const row = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset(ownerId)).first<{ last_id: string | null }>();
  try {
    const parsed: unknown = JSON.parse(String(row?.last_id ?? "null"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (!isCurrentOddsRelayG3Plan(parsed, ownerId)) return null;
    return parsed as OddsRelayG3Plan;
  } catch {
    return null;
  }
}

async function readPreviousOddsRelayTokenSpend(
  db: D1DatabaseBinding,
  ownerId: string,
): Promise<number> {
  const row = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset(ownerId)).first<{ last_id: string | null }>();
  try {
    const parsed: unknown = JSON.parse(String(row?.last_id ?? "null"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return 0;
    const plan = parsed as { owner_id?: unknown; stats?: { tokens_spent?: unknown } };
    if (plan.owner_id !== ownerId) return 0;
    const spent = Number(plan.stats?.tokens_spent ?? 0);
    return Number.isFinite(spent) && spent > 0 ? spent : 0;
  } catch {
    return 0;
  }
}

async function readPreviousOddsRelayPlan(
  db: D1DatabaseBinding,
  ownerId: string,
): Promise<JsonRecord | null> {
  const row = await db.prepare(
    "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset(ownerId)).first<{ last_id: string | null }>();
  try {
    const parsed: unknown = JSON.parse(String(row?.last_id ?? "null"));
    const plan = object(parsed);
    return plan?.["owner_id"] === ownerId ? plan : null;
  } catch {
    return null;
  }
}

/**
 * Carry forward compatible paid closing pages when rebuilding a v5 plan
 * with the expanded Global pass. A job is resumed only when its target IDs
 * and actual sport keys are identical; the region and date remain part of
 * the job key so a cursor cannot be applied to a different provider query.
 */
export function migrateOddsRelayG3PlanProgressV6(
  next: Record<string, unknown>,
  previousValue: unknown,
): Record<string, unknown> {
  const previous = object(previousValue);
  if (!previous || previous["version"] !== 5 || previous["owner_id"] !== next["owner_id"]) {
    return next;
  }

  const nextJobs = array(next["jobs"]).map(object).filter((job): job is JsonRecord => job !== null);
  const oldJobs = array(previous["jobs"]).map(object).filter((job): job is JsonRecord => job !== null);
  const previousStats = object(previous["stats"]) ?? {};
  const previousMarketDiagnostics = object(previousStats["closing_market_diagnostics"]) ?? {};
  const replayLocalPagesForParserFix =
    Number(previousStats["quotes_saved"] ?? 0) === 0 &&
    Number(previousStats["events_matched"] ?? 0) === 0 &&
    Number(previousMarketDiagnostics["h2h_markets_with_complete_timed_triplets"] ?? 0) > 0;
  if (replayLocalPagesForParserFix) {
    // A previous plan observed complete, source-timestamped markets but wrote no rows.
    // Re-fetch its local pages under the corrected bookmaker identity parser;
    // quote=true and the existing step cap/reserve still guard every page.
    next["local_pages_replayed_for_parser_fix"] = true;
  }
  const oldByKey = new Map<string, JsonRecord>();
  for (const job of oldJobs) {
    const key = String(job["region"] ?? "") + "|" + String(job["date"] ?? "");
    oldByKey.set(key, job);
  }

  for (const job of nextJobs) {
    const key = String(job["region"] ?? "") + "|" + String(job["date"] ?? "");
    const old = oldByKey.get(key);
    if (!old) continue;
    const ids = (value: unknown) => array(value).map(item => String(object(item)?.["id"] ?? ""));
    const nextIds = ids(job["targets"]).sort();
    const oldIds = ids(old["targets"]).sort();
    const nextSports = array(job["sport_keys"]).map(String).sort();
    const oldSports = array(old["sport_keys"]).map(String).sort();
    if (nextIds.length !== oldIds.length ||
        nextIds.some((id, index) => id !== oldIds[index]) ||
        nextSports.length !== oldSports.length ||
        nextSports.some((sport, index) => sport !== oldSports[index])) continue;
    const previouslyCovered = new Set(
      array(previous["targets_with_complete_triplets"]).filter(
        (value): value is string => typeof value === "string",
      ),
    );
    // An incomplete fallback cursor is safe to resume only when the paid
    // request's target set will remain unchanged after the complete-triplet
    // filter. Completed jobs need no further request and can always be kept.
    if (job["is_fallback"] === true && old["complete"] !== true &&
        oldIds.some(id => previouslyCovered.has(id))) continue;
    if (job["is_fallback"] === true && old["fallback_targets_filtered"] === true) {
      job["fallback_targets_filtered"] = true;
    }
    if (replayLocalPagesForParserFix) {
      // Reset each matching primary job for one safe replay through the
      // corrected parser; every page remains quote-priced and budget-limited.
      job["cursor"] = null;
      job["complete"] = false;
      job["pages"] = 0;
      continue;
    }
    job["cursor"] = typeof old["cursor"] === "string" ? old["cursor"] : null;
    job["complete"] = old["complete"] === true;
    job["pages"] = Math.max(0, Number(old["pages"] ?? 0));
  }

  const oldStats = object(previous["stats"]) ?? {};
  const nextStats = object(next["stats"]) ?? {};
  const numeric = (value: unknown) => {
    const n = Number(value ?? 0);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const additiveKeys = [
    "quote_requests", "priced_requests", "pages_fetched", "events_seen",
    "events_matched", "unmatched_events", "ambiguous_events",
    "closing_events_with_id", "closing_events_with_event_id_alias",
    "closing_events_with_sport_key", "closing_events_matching_provider_event_id",
    "closing_events_matching_id_and_sport_key",
    "closing_events_matching_id_sport_and_teams",
    "closing_events_matching_full_identity", "quotes_saved",
    "complete_bookmaker_triplets", "invalid_closing_markets", "provider_errors",
  ];
  for (const key of additiveKeys) nextStats[key] = numeric(oldStats[key]) + numeric(nextStats[key]);
  for (const key of ["tokens_spent", "tokens_remaining"] as const) {
    if (oldStats[key] != null) {
      nextStats[key] = key === "tokens_spent"
        ? Math.max(numeric(oldStats[key]), numeric(nextStats[key]))
        : numeric(oldStats[key]);
    }
  }

  // Free discovery is rerun to build the new Global fallback; retain the
  // historical counters and add this new pass rather than hiding its work.
  for (const key of [
    "discovery_requests", "discovery_events_seen",
    "discovery_target_links", "discovery_window_splits",
  ]) {
    nextStats[key] = numeric(oldStats[key]) + numeric(nextStats[key]);
  }
  for (const key of ["global_fallback_targets_mapped", "global_fallback_events_seen"]) {
    nextStats[key] = numeric(nextStats[key]);
  }

  const oldMarket = object(oldStats["closing_market_diagnostics"]) ?? {};
  const nextMarket = object(nextStats["closing_market_diagnostics"]) ?? {};
  const market: JsonRecord = {};
  for (const key of new Set([...Object.keys(oldMarket), ...Object.keys(nextMarket)])) {
    market[key] = numeric(oldMarket[key]) + numeric(nextMarket[key]);
  }
  nextStats["closing_market_diagnostics"] = market;
  next["stats"] = nextStats;

  const oldQuotes = array(previous["targets_with_quotes"]).filter((value): value is string => typeof value === "string");
  const oldTriplets = array(previous["targets_with_complete_triplets"]).filter((value): value is string => typeof value === "string");
  next["targets_with_quotes"] = [...new Set([...oldQuotes, ...array(next["targets_with_quotes"]).filter((value): value is string => typeof value === "string")])];
  next["targets_with_complete_triplets"] = [...new Set([...oldTriplets, ...array(next["targets_with_complete_triplets"]).filter((value): value is string => typeof value === "string")])];

  const firstIncomplete = nextJobs.findIndex(job => job["complete"] !== true);
  const nextCursor = firstIncomplete < 0 ? nextJobs.length : firstIncomplete;
  next["job_cursor"] = nextCursor;
  next["phase"] = nextCursor >= nextJobs.length ? "complete" : "import";
  if (typeof previous["last_step_at"] === "string") next["last_step_at"] = previous["last_step_at"];
  if (typeof previous["last_step_reason"] === "string") next["last_step_reason"] = previous["last_step_reason"];
  return next;
}

async function savePlan(db: D1DatabaseBinding, plan: OddsRelayG3Plan): Promise<void> {
  plan.updated_at = new Date().toISOString();
  const status = plan.phase === "complete" ? "complete" : "running";
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
    "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    dataset(plan.owner_id),
    JSON.stringify(plan),
    plan.stats.quotes_saved,
    plan.eligible_targets_total,
    status,
    plan.updated_at,
  ).run();
  if (!result.success) throw new Error("ODDSRELAY_G3_PLAN_SAVE_FAILED");
}

async function buildPlan(
  db: D1DatabaseBinding,
  ownerId: string,
  apiKey: string,
  now = new Date(),
): Promise<OddsRelayG3Plan> {
  const [regionsResponse, history] = await Promise.all([
    fetchOddsRelayJson(apiKey, "/v2/regions"),
    readGlobalOwnerHistoryRows(db, ownerId, "2024-01-01T00:00:00.000Z", now.toISOString()),
  ]);
  if (!regionsResponse.ok) throw new Error("ODDSRELAY_REGIONS_" + (regionsResponse.error_code ?? "FAILED"));
  if (history.source_rows_truncated) throw new Error("ODDSRELAY_G3_OWNER_HISTORY_TRUNCATED");

  const regions = summarizeOddsRelayRegions(regionsResponse.payload).map(item => item.code);
  const canonical = deduplicateGlobalOwnerG3Targets(
    history.rows.filter(isEligibleGlobalOwnerHistoryRow),
  ).sort((a, b) =>
    Date.parse(String(a.kickoff_at ?? "")) - Date.parse(String(b.kickoff_at ?? "")) ||
    String(a.id ?? "").localeCompare(String(b.id ?? "")),
  );
  const split = splitGlobalOwnerHistoryChronologically(canonical);
  const validation = split.validation;
  const holdout = split.holdout;
  const endDay = utcDayBefore(now);
  const archiveTargets = [...validation, ...holdout].filter(row => {
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(kickoff)) return false;
    const day = new Date(kickoff).toISOString().slice(0, 10);
    return day >= ODDSRELAY_G3_HISTORY_START_DAY && day <= endDay;
  });

  const targetGroups: Array<{
    region: string;
    is_fallback: boolean;
    targets: OddsRelayG3Target[];
  }> = [];
  const primaryTargetsByRegion = new Map<string, OddsRelayG3Target[]>();
  const globalFallbackTargets: OddsRelayG3Target[] = [];

  for (const row of archiveTargets) {
    const assignment = getOddsRelayG3TargetRegionAssignment(row.country, regions);
    if (!assignment.primary_region && !assignment.use_global_fallback) continue;
    const target: OddsRelayG3Target = {
      id: String(row.id),
      owner_id: ownerId,
      external_id: String(row.external_id ?? ""),
      source: String(row.source ?? ""),
      country: String(row.country ?? ""),
      competition: String(row.competition ?? ""),
      gender: String(row.gender ?? "men"),
      home_team: String(row.home_team ?? ""),
      away_team: String(row.away_team ?? ""),
      kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
      competition_keys: [],
      sport_keys: [],
      provider_event_ids: [],
    };

    // If a supported country-region exists, query that precise region first.
    // Countries without a provider region go directly to the explicit Global
    // board instead of being dropped or requiring a country-specific catalogue.
    if (assignment.primary_region) {
      const list = primaryTargetsByRegion.get(assignment.primary_region) ?? [];
      list.push(target);
      primaryTargetsByRegion.set(assignment.primary_region, list);
    }

    // Every eligible non-EUROPA target gets an independent exact-identity
    // pass against the Global bookmaker board, including countries whose
    // primary region resolves to Global because their own region is absent.
    if (assignment.use_global_fallback) {
      globalFallbackTargets.push({
        ...target,
        competition_keys: ["*"],
        sport_keys: [],
        provider_event_ids: [],
      });
    }
  }

  for (const [region, targets] of primaryTargetsByRegion) {
    targetGroups.push({ region, is_fallback: false, targets });
  }
  if (globalFallbackTargets.length) {
    targetGroups.push({
      region: "global",
      is_fallback: true,
      targets: globalFallbackTargets,
    });
  }

  // Local catalog matching remains strict. The Global fallback uses the
  // soccer event-state feed directly and narrows in memory by exact team
  // order, kickoff, and competition identity.
  const catalogs = new Map<string, ReturnType<typeof summarizeOddsRelaySports>>();
  for (const region of [...new Set(targetGroups.filter(group => !group.is_fallback).map(group => group.region))].sort()) {
    const competitionRows: ReturnType<typeof summarizeOddsRelaySports> = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query = new URLSearchParams({ region });
      if (cursor) query.set("cursor", cursor);
      const response = await fetchOddsRelayJson(apiKey, "/v2/sports?" + query.toString());
      if (!response.ok) throw new Error("ODDSRELAY_SPORTS_" + region + "_" + (response.error_code ?? "FAILED"));
      competitionRows.push(...summarizeOddsRelaySports(response.payload));
      cursor = oddsRelayNextCursor(response.payload);
      pages++;
    } while (cursor && pages < 12);
    if (cursor) throw new Error("ODDSRELAY_SPORTS_PAGINATION_INCOMPLETE_" + region);
    catalogs.set(region, competitionRows);
  }

  const jobsByRegionDay = new Map<string, OddsRelayG3Job>();
  for (const group of targetGroups) {
    const catalog = catalogs.get(group.region) ?? [];
    for (const target of group.targets) {
      if (!group.is_fallback) {
        target.competition_keys = matchOddsRelayG3SportKeys(target, catalog, group.region);
      }
      const date = target.kickoff_at.slice(0, 10);
      const key = group.region + "|" + date + "|" + (group.is_fallback ? "fallback" : "primary");
      const job = jobsByRegionDay.get(key) ?? {
        region: group.region,
        date,
        is_fallback: group.is_fallback,
        fallback_targets_filtered: false,
        sport_keys: [],
        targets: [],
        cursor: null,
        complete: false,
        pages: 0,
      };
      // Global fallback targets are identified by their exact target identity
      // below; "*" is an internal sentinel, never sent to the provider.
      if (group.is_fallback || (target.competition_keys?.length ?? 0) > 0) job.targets.push(target);
      jobsByRegionDay.set(key, job);
    }
  }

  let discoveryRequests = 0;
  let discoveryEventsSeen = 0;
  let discoveryTargetLinks = 0;
  let discoveryWindowSplits = 0;
  let globalFallbackEventsSeen = 0;
  const MAX_EVENT_STATE_PAGES = 12;

  // OddsRelay documents a maximum seven-day event-state listing window.
  // Some busy leagues/regions need more than twelve pages for seven days.
  // Instead of discarding the entire plan, split only that overfull window
  // into smaller contiguous UTC ranges and restart discovery within each.
  const readEventStateWindow = async (
    region: string,
    fromDay: string,
    toDay: string,
  ): Promise<JsonRecord[]> => {
    let cursor: string | null = null;
    let pages = 0;
    const rows: JsonRecord[] = [];
    const seenCursors = new Set<string>();

    do {
      const params = buildOddsRelayEventStateParams(region, fromDay, toDay);
      if (cursor) params.set("cursor", cursor);
      const response = await fetchOddsRelayJson(apiKey, "/v2/events/state?" + params.toString());
      discoveryRequests++;
      if (!response.ok) {
        throw new Error("ODDSRELAY_EVENT_STATE_" + region + "_" + fromDay + "_" +
          toDay + "_" + (response.error_code ?? "FAILED"));
      }
      const pageRows = oddsRelayRows(response.payload, ["data", "events", "results", "response", "items"]);
      discoveryEventsSeen += pageRows.length;
      rows.push(...pageRows);
      const nextCursor = oddsRelayNextCursor(response.payload);
      pages++;

      if (nextCursor && seenCursors.has(nextCursor)) {
        throw new Error("ODDSRELAY_EVENT_STATE_CURSOR_LOOP_" + region + "_" + fromDay + "_" + toDay);
      }
      if (nextCursor) seenCursors.add(nextCursor);
      cursor = nextCursor;
    } while (cursor && pages < MAX_EVENT_STATE_PAGES);

    if (cursor) {
      const halves = splitOddsRelayG3EventStateWindow(fromDay, toDay);
      if (!halves) {
        throw new Error("ODDSRELAY_EVENT_STATE_PAGINATION_INCOMPLETE_" + region + "_" +
          fromDay + "_" + toDay);
      }
      discoveryWindowSplits++;
      const left = await readEventStateWindow(region, halves.left.from, halves.left.to);
      const right = await readEventStateWindow(region, halves.right.from, halves.right.to);
      return [...left, ...right];
    }
    return rows;
  };

  const groupsByRegionStage = new Map<string, {
    region: string;
    is_fallback: boolean;
    jobs: OddsRelayG3Job[];
  }>();
  for (const job of jobsByRegionDay.values()) {
    const region = job.region;
    const isFallback = job.is_fallback === true;
    const key = region + "|" + (isFallback ? "fallback" : "primary");
    const entry = groupsByRegionStage.get(key) ?? {
      region,
      is_fallback: isFallback,
      jobs: [],
    };
    entry.jobs.push(job);
    groupsByRegionStage.set(key, entry);
  }

  for (const group of groupsByRegionStage.values()) {
    const jobsByWindow = new Map<string, { from: string; to: string; jobs: OddsRelayG3Job[] }>();
    for (const job of group.jobs) {
      const window = getOddsRelayG3EventStateWindow(job.date, ODDSRELAY_G3_HISTORY_START_DAY, endDay);
      const key = window.from + "|" + window.to;
      const current = jobsByWindow.get(key) ?? { ...window, jobs: [] };
      current.jobs.push(job);
      jobsByWindow.set(key, current);
    }

    for (const window of jobsByWindow.values()) {
      const targets = [...new Map(
        window.jobs.flatMap(job => job.targets).map(target => [target.id, target]),
      ).values()];
      const events = await readEventStateWindow(group.region, window.from, window.to);
      if (group.is_fallback) globalFallbackEventsSeen += events.length;

      for (const event of events) {
        const candidates = targets.filter(target => group.is_fallback
          ? oddsRelayGlobalFallbackEventStateMatchesG3Target(event, target)
          : oddsRelayEventStateMatchesG3Target(event, target, target.competition_keys ?? []),
        );
        const uniqueCandidates = [...new Map(candidates.map(target => [target.id, target])).values()];
        if (uniqueCandidates.length !== 1) continue;
        const target = uniqueCandidates[0]!;
        const row = object(event);
        if (!row) continue;
        const sportKey = String(row["sport_key"] ?? "").trim();
        const eventId = String(row["id"] ?? "").trim();
        if (!sportKey.startsWith("soccer") || !eventId) continue;
        if (!target.sport_keys.includes(sportKey)) target.sport_keys.push(sportKey);
        const eventIds = [
          eventId,
          ...array(row["previous_ids"]).map(value => String(value ?? "").trim()),
        ].filter(Boolean);
        for (const id of eventIds) {
          if (!target.provider_event_ids!.includes(id)) target.provider_event_ids!.push(id);
        }
        discoveryTargetLinks++;
      }
    }

    // Only after every (possibly adaptively split) window in this region/stage
    // has completed do we prepare paid per-UTC-day closing jobs.
    for (const job of group.jobs) {
      job.targets = job.targets.filter(target => target.sport_keys.length > 0);
      job.sport_keys = [...new Set(job.targets.flatMap(target => target.sport_keys))].sort();
    }
  }

  const jobs = [...jobsByRegionDay.values()]
    .filter(job => job.targets.length > 0 && job.sport_keys.length > 0)
    .sort((a, b) =>
      Number(a.is_fallback === true) - Number(b.is_fallback === true) ||
      a.date.localeCompare(b.date) ||
      a.region.localeCompare(b.region),
    );
  const mappedTargetIds = new Set(jobs.flatMap(job => job.targets.map(target => target.id)));
  const globalFallbackTargetIds = new Set(
    jobs.filter(job => job.is_fallback === true).flatMap(job => job.targets.map(target => target.id)),
  );

  const validationStart = Date.parse(String(holdout[0]?.kickoff_at ?? "9999-12-31"));
  const validationInArchive = archiveTargets.filter(row =>
    Date.parse(String(row.kickoff_at ?? "")) < validationStart,
  ).length;
  const holdoutInArchive = archiveTargets.length - validationInArchive;
  const targetsWithSportKeys = mappedTargetIds.size;
  const targetsUnmapped = Math.max(0, archiveTargets.length - targetsWithSportKeys);

  return {
    version: ODDSRELAY_G3_PLAN_VERSION,
    owner_id: ownerId,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    phase: jobs.length ? "import" : "complete",
    archive_from: ODDSRELAY_G3_HISTORY_START_DAY,
    archive_to: endDay,
    history_rows_total: canonical.length,
    validation_targets_total: validationInArchive,
    holdout_targets_total: holdoutInArchive,
    eligible_targets_total: archiveTargets.length,
    targets_with_sport_keys: targetsWithSportKeys,
    targets_unmapped: Math.max(0, targetsUnmapped),
    global_fallback_targets_total: globalFallbackTargets.length,
    jobs,
    job_cursor: 0,
    targets_with_quotes: [],
    targets_with_complete_triplets: [],
    stats: {
      quote_requests: 0,
      priced_requests: 0,
      tokens_spent: 0,
      tokens_remaining: null,
      pages_fetched: 0,
      events_seen: 0,
      events_matched: 0,
      unmatched_events: 0,
      ambiguous_events: 0,
      closing_events_with_id: 0,
      closing_events_with_event_id_alias: 0,
      closing_events_with_sport_key: 0,
      closing_events_matching_provider_event_id: 0,
      closing_events_matching_id_and_sport_key: 0,
      closing_events_matching_id_sport_and_teams: 0,
      closing_events_matching_full_identity: 0,
      closing_market_diagnostics: {
        events_with_bookmakers: 0, bookmakers_seen: 0,
        bookmakers_with_provider_key: 0, bookmakers_with_title: 0,
        bookmakers_with_derived_key: 0, bookmakers_without_usable_identity: 0,
        bookmakers_with_h2h: 0,
        h2h_markets_seen: 0, outcomes_seen: 0, outcomes_with_recognized_selection: 0,
        outcomes_with_valid_price: 0, outcomes_with_valid_close_at: 0,
        outcomes_with_valid_first_seen: 0, outcomes_with_all_valid_fields: 0,
        h2h_markets_with_all_1x2_selections: 0, h2h_markets_with_complete_timed_triplets: 0,
        h2h_markets_missing_selection: 0, h2h_markets_duplicate_selection: 0,
        h2h_markets_invalid_price: 0, h2h_markets_invalid_close_at: 0,
        h2h_markets_invalid_first_seen: 0, h2h_markets_close_after_kickoff: 0,
        h2h_markets_first_seen_after_kickoff: 0, h2h_markets_timestamp_spread: 0,
      },
      quotes_saved: 0,
      complete_bookmaker_triplets: 0,
      invalid_closing_markets: 0,
      provider_errors: 0,
      discovery_requests: discoveryRequests,
      discovery_events_seen: discoveryEventsSeen,
      discovery_target_links: discoveryTargetLinks,
      discovery_window_splits: discoveryWindowSplits,
      global_fallback_targets_mapped: globalFallbackTargetIds.size,
      global_fallback_events_seen: globalFallbackEventsSeen,
    },
    last_step_at: null,
    last_step_reason: jobs.length ? null : "NO_VERIFIED_EVENT_STATE_SPORT_KEY_MATCHES",
  };
}

function summary(plan: OddsRelayG3Plan, keyConfigured: boolean): Record<string, unknown> {
  return {
    ok: true,
    source: "OddsRelay",
    key_configured: keyConfigured,
    status: plan.phase === "complete" ? "complete" : "running",
    phase: plan.phase,
    archive_from: plan.archive_from,
    archive_to: plan.archive_to,
    owner_history_fixtures: plan.history_rows_total,
    validation_targets_in_archive: plan.validation_targets_total,
    holdout_targets_in_archive: plan.holdout_targets_total,
    targets_total: plan.eligible_targets_total,
    targets_with_sport_keys: plan.targets_with_sport_keys,
    targets_unmapped: plan.targets_unmapped,
    global_fallback_targets_total: plan.global_fallback_targets_total,
    local_pages_replayed_for_parser_fix: plan.local_pages_replayed_for_parser_fix === true,
    global_fallback_targets_mapped: plan.stats.global_fallback_targets_mapped,
    global_fallback_jobs_total: plan.jobs.filter(job => job.is_fallback === true).length,
    global_fallback_jobs_completed: plan.jobs.filter(job => job.is_fallback === true && job.complete).length,
    global_fallback_events_seen: plan.stats.global_fallback_events_seen,
    jobs_total: plan.jobs.length,
    jobs_completed: plan.jobs.filter(job => job.complete).length,
    discovery_requests: plan.stats.discovery_requests,
    discovery_events_seen: plan.stats.discovery_events_seen,
    discovery_target_links: plan.stats.discovery_target_links,
    discovery_window_splits: plan.stats.discovery_window_splits,
    pages_fetched: plan.stats.pages_fetched,
    events_seen: plan.stats.events_seen,
    events_matched: plan.stats.events_matched,
    unmatched_events: plan.stats.unmatched_events,
    ambiguous_events: plan.stats.ambiguous_events,
    closing_events_with_id: Number(plan.stats.closing_events_with_id ?? 0),
    closing_events_with_event_id_alias: Number(plan.stats.closing_events_with_event_id_alias ?? 0),
    closing_events_with_sport_key: Number(plan.stats.closing_events_with_sport_key ?? 0),
    closing_events_matching_provider_event_id: Number(plan.stats.closing_events_matching_provider_event_id ?? 0),
    closing_events_matching_id_and_sport_key: Number(plan.stats.closing_events_matching_id_and_sport_key ?? 0),
    closing_events_matching_id_sport_and_teams: Number(plan.stats.closing_events_matching_id_sport_and_teams ?? 0),
    closing_events_matching_full_identity: Number(plan.stats.closing_events_matching_full_identity ?? 0),
    closing_market_diagnostics: plan.stats.closing_market_diagnostics ?? null,
    quotes_saved_total: plan.stats.quotes_saved,
    complete_bookmaker_triplets: plan.stats.complete_bookmaker_triplets,
    targets_with_quotes: plan.targets_with_quotes.length,
    targets_with_complete_triplets: plan.targets_with_complete_triplets.length,
    quote_requests: plan.stats.quote_requests,
    priced_requests: plan.stats.priced_requests,
    tokens_spent: plan.stats.tokens_spent,
    tokens_remaining: plan.stats.tokens_remaining,
    last_step_at: plan.last_step_at,
    last_step_reason: plan.last_step_reason,
  };
}

function extractClosingEvents(payload: unknown): JsonRecord[] {
  const root = object(payload);
  const nested = object(root?.["data"]);
  const rows = oddsRelayRows(payload, ["events", "data", "results", "response", "items"]);
  if (rows.length) return rows;
  if (Array.isArray(nested?.["events"])) {
    return (nested["events"] as unknown[]).map(object).filter((row): row is JsonRecord => row !== null);
  }
  return [];
}

function buildOddsRelayQuoteRows(
  parsed: OddsRelayG3ClosingParseResult,
  targetsById: Map<string, OddsRelayG3Target>,
  now: string,
  region: string,
  date: string,
): Array<{ sql: string; values: Array<string | number | null> }> {
  return parsed.quotes.map(quote => {
    const target = targetsById.get(quote.target_id);
    if (!target) throw new Error("ODDSRELAY_G3_TARGET_MISSING_AFTER_MATCH");
    const providerFixtureIdentity = quote.event_id + "|" + quote.closing_batch_id;
    const rawQuote = {
      import_method: "oddsrelay_historical_closing_api",
      source_endpoint: "GET /v2/historical/closing",
      source_url: "https://oddsrelay.io/docs/guides/historical-odds",
      source_region: region,
      provider_region: region,
      provider_date: date,
      provider_event_id: quote.event_id,
      provider_sport_key: quote.sport_key,
      provider_commence_time: quote.provider_commence_time,
      target_kickoff_at: target.kickoff_at,
      bookmaker_key: quote.bookmaker_key,
      market_key: quote.market_key,
      price_time_kind: "closing_before_kickoff",
      closing_before_kickoff_verified: true,
      source_cutoff: "scheduled_kickoff",
      odds_stage: "closing",
      closing_batch_id: quote.closing_batch_id,
      first_seen: quote.first_seen,
      close_at: quote.close_at,
      close_price: quote.odds,
      target_result_verified: true,
      target_match_id: target.id,
      target_country: target.country,
      target_competition: target.competition,
    };
    return {
      sql: "INSERT OR IGNORE INTO provider_odds (" +
        "id,owner_id,match_id,provider,provider_fixture_id,bookmaker,sport,market_group_id,market_id,market_name," +
        "selection_id,selection_label,selection_side,selection_line,selection_handicap,odds,suspended,phase," +
        "price_timestamp,provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection" +
        ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      values: [
        "",
        target.owner_id,
        target.id,
        "oddsrelay-historical",
        providerFixtureIdentity,
        quote.bookmaker,
        "soccer",
        "h2h",
        quote.market_key,
        "Match Winner",
        quote.selection_label,
        quote.selection_label,
        quote.selection,
        null,
        null,
        quote.odds,
        0,
        "prematch",
        quote.close_at,
        now,
        now,
        JSON.stringify(rawQuote),
        "1X2",
        quote.selection,
      ],
    };
  });
}

async function persistOddsRelayQuotes(
  mainDb: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  mainTargets: OddsRelayG3Target[],
  parsed: OddsRelayG3ClosingParseResult,
  now: string,
  region: string,
  date: string,
): Promise<number> {
  const distinctTargetIds = [...new Set(parsed.quotes.map(quote => quote.target_id))];
  const targetsById = new Map(mainTargets.map(target => [target.id, target]));
  const mirrorRows: D1OddsMirrorMatch[] = distinctTargetIds.map(id => {
    const target = targetsById.get(id);
    if (!target) throw new Error("ODDSRELAY_G3_TARGET_MISSING_BEFORE_MIRROR");
    return {
      id: target.id,
      owner_id: target.owner_id,
      external_id: target.external_id || target.id,
      source: target.source || "API-Football-Global-History",
      competition: target.competition || null,
      country: target.country,
      gender: target.gender || "men",
      home_team: target.home_team,
      away_team: target.away_team,
      kickoff_at: target.kickoff_at,
      kickoff_date: target.kickoff_at.slice(0, 10),
      status: "finished",
    };
  });
  if (mirrorRows.length) await mirrorD1MatchesToOdds(mainDb, oddsDb, mirrorRows, now);

  const rawRows = buildOddsRelayQuoteRows(parsed, targetsById, now, region, date);
  const statements: Array<ReturnType<D1DatabaseBinding["prepare"]>> = [];
  for (const item of rawRows) {
    const quoteId = await stableOddsQuoteId({
      provider: "oddsrelay-historical",
      fixtureId: String(item.values[4] ?? ""),
      bookmaker: String(item.values[5] ?? ""),
      marketGroupId: "h2h",
      marketId: "h2h",
      mappedMarket: "1X2",
      mappedSelection: String(item.values[23] ?? ""),
    });
    item.values[0] = quoteId;
    statements.push(oddsDb.prepare(item.sql).bind(...item.values));
  }
  let inserted = 0;
  for (let offset = 0; offset < statements.length; offset += 40) {
    const chunk = statements.slice(offset, offset + 40);
    const results = await oddsDb.batch(chunk);
    if (results.length !== chunk.length || results.some(result => result.success !== true)) {
      throw new Error("ODDSRELAY_G3_QUOTE_BATCH_FAILED");
    }
    inserted += results.reduce((sum, result) => sum + Number(result.meta?.changes ?? 0), 0);
    if (offset + chunk.length < statements.length) {
      await new Promise<void>(resolve => setTimeout(resolve, 75));
    }
  }
  return inserted;
}

/**
 * Safe public health projection for the scheduled importer. Never return the
 * serialized plan, owner id, target ids, provider event ids or bookmaker rows.
 */
export function summarizeOddsRelayG3PublicHealth(
  row: {
    last_id: string | null;
    status: string | null;
    imported_rows?: number | null;
    updated_at: string | null;
  } | null,
  ownerId: string,
): Record<string, unknown> {
  let plan: JsonRecord = {};
  try {
    const parsed: unknown = JSON.parse(String(row?.last_id ?? "{}"));
    plan = object(parsed) ?? {};
  } catch {
    plan = {};
  }
  const planCurrent = isCurrentOddsRelayG3Plan(plan, ownerId);
  const stats = object(plan["stats"]) ?? {};
  const jobs = array(plan["jobs"]);
  const numeric = (value: unknown) => {
    const number = Number(value ?? 0);
    return Number.isFinite(number) && number >= 0 ? number : 0;
  };
  return {
    status: row ? (planCurrent ? String(row.status ?? "running") : "stale_plan") : "not_started",
    phase: planCurrent ? String(plan["phase"] ?? "not_started") : row ? "stale_plan" : "not_started",
    plan_version: numeric(plan["version"]),
    plan_current: planCurrent,
    archive_from: typeof plan["archive_from"] === "string" ? plan["archive_from"] : null,
    archive_to: typeof plan["archive_to"] === "string" ? plan["archive_to"] : null,
    owner_history_fixtures: numeric(plan["history_rows_total"]),
    targets_total: numeric(plan["eligible_targets_total"]),
    validation_targets_in_archive: numeric(plan["validation_targets_total"]),
    holdout_targets_in_archive: numeric(plan["holdout_targets_total"]),
    targets_with_sport_keys: numeric(plan["targets_with_sport_keys"]),
    targets_unmapped: numeric(plan["targets_unmapped"]),
    global_fallback_targets_total: numeric(plan["global_fallback_targets_total"]),
    local_pages_replayed_for_parser_fix: plan["local_pages_replayed_for_parser_fix"] === true,
    global_fallback_targets_mapped: numeric(stats["global_fallback_targets_mapped"]),
    global_fallback_jobs_total: jobs.filter(job => object(job)?.["is_fallback"] === true).length,
    global_fallback_jobs_completed: jobs.filter(job =>
      object(job)?.["is_fallback"] === true && object(job)?.["complete"] === true,
    ).length,
    global_fallback_events_seen: numeric(stats["global_fallback_events_seen"]),
    jobs_total: jobs.length,
    jobs_completed: jobs.filter(job => object(job)?.["complete"] === true).length,
    discovery_requests: numeric(stats["discovery_requests"]),
    discovery_events_seen: numeric(stats["discovery_events_seen"]),
    discovery_target_links: numeric(stats["discovery_target_links"]),
    discovery_window_splits: numeric(stats["discovery_window_splits"]),
    pages_fetched: numeric(stats["pages_fetched"]),
    events_seen: numeric(stats["events_seen"]),
    events_matched: numeric(stats["events_matched"]),
    unmatched_events: numeric(stats["unmatched_events"]),
    ambiguous_events: numeric(stats["ambiguous_events"]),
    closing_events_with_id: numeric(stats["closing_events_with_id"]),
    closing_events_with_event_id_alias: numeric(stats["closing_events_with_event_id_alias"]),
    closing_events_with_sport_key: numeric(stats["closing_events_with_sport_key"]),
    closing_events_matching_provider_event_id: numeric(stats["closing_events_matching_provider_event_id"]),
    closing_events_matching_id_and_sport_key: numeric(stats["closing_events_matching_id_and_sport_key"]),
    closing_events_matching_id_sport_and_teams: numeric(stats["closing_events_matching_id_sport_and_teams"]),
    closing_events_matching_full_identity: numeric(stats["closing_events_matching_full_identity"]),
    closing_market_diagnostics: (() => {
      const market = object(stats["closing_market_diagnostics"]) ?? {};
      return {
        events_with_bookmakers: numeric(market["events_with_bookmakers"]),
        bookmakers_seen: numeric(market["bookmakers_seen"]),
        bookmakers_with_provider_key: numeric(market["bookmakers_with_provider_key"]),
        bookmakers_with_title: numeric(market["bookmakers_with_title"]),
        bookmakers_with_derived_key: numeric(market["bookmakers_with_derived_key"]),
        bookmakers_without_usable_identity: numeric(market["bookmakers_without_usable_identity"]),
        bookmakers_with_h2h: numeric(market["bookmakers_with_h2h"]),
        h2h_markets_seen: numeric(market["h2h_markets_seen"]),
        outcomes_seen: numeric(market["outcomes_seen"]),
        outcomes_with_recognized_selection: numeric(market["outcomes_with_recognized_selection"]),
        outcomes_with_valid_price: numeric(market["outcomes_with_valid_price"]),
        outcomes_with_valid_close_at: numeric(market["outcomes_with_valid_close_at"]),
        outcomes_with_valid_first_seen: numeric(market["outcomes_with_valid_first_seen"]),
        outcomes_with_all_valid_fields: numeric(market["outcomes_with_all_valid_fields"]),
        h2h_markets_with_all_1x2_selections: numeric(market["h2h_markets_with_all_1x2_selections"]),
        h2h_markets_with_complete_timed_triplets: numeric(market["h2h_markets_with_complete_timed_triplets"]),
        h2h_markets_missing_selection: numeric(market["h2h_markets_missing_selection"]),
        h2h_markets_duplicate_selection: numeric(market["h2h_markets_duplicate_selection"]),
        h2h_markets_invalid_price: numeric(market["h2h_markets_invalid_price"]),
        h2h_markets_invalid_close_at: numeric(market["h2h_markets_invalid_close_at"]),
        h2h_markets_invalid_first_seen: numeric(market["h2h_markets_invalid_first_seen"]),
        h2h_markets_close_after_kickoff: numeric(market["h2h_markets_close_after_kickoff"]),
        h2h_markets_first_seen_after_kickoff: numeric(market["h2h_markets_first_seen_after_kickoff"]),
        h2h_markets_timestamp_spread: numeric(market["h2h_markets_timestamp_spread"]),
      };
    })(),
    quotes_saved_total: numeric(stats["quotes_saved"] ?? row?.imported_rows),
    complete_bookmaker_triplets: numeric(stats["complete_bookmaker_triplets"]),
    tokens_spent: numeric(stats["tokens_spent"]),
    tokens_remaining: stats["tokens_remaining"] == null ? null : numeric(stats["tokens_remaining"]),
    last_step_reason: typeof plan["last_step_reason"] === "string" ? plan["last_step_reason"] : null,
    last_step_at: typeof plan["last_step_at"] === "string" ? plan["last_step_at"] : null,
    updated_at: row?.updated_at ?? null,
  };
}

export function summarizeOddsRelayG3ImportState(plan: OddsRelayG3Plan, keyConfigured: boolean): Record<string, unknown> {
  return summary(plan, keyConfigured);
}

export async function readOddsRelayG3ImportState(
  db: D1DatabaseBinding,
  ownerId: string,
  keyConfigured: boolean,
): Promise<Record<string, unknown>> {
  const plan = await readPlan(db, ownerId);
  return plan ? summary(plan, keyConfigured) : {
    ok: true,
    source: "OddsRelay",
    key_configured: keyConfigured,
    status: "not_started",
    phase: "not_started",
    note: "OddsRelay G3 importer has not been initialized.",
  };
}

/**
 * Initialize and advance one bounded OddsRelay archive step under a single
 * owner-scoped D1 lease. Browser requests and the Worker cron share this path,
 * so only one paid page can be in flight for an owner at a time.
 */
export async function advanceOddsRelayG3Import(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  apiKey: string,
  options: { now?: Date; maxPages?: number; maxTokenSpend?: number } = {},
): Promise<Record<string, unknown>> {
  const lease = await withOddsRelayG3ImportLease(db, ownerId, async () => {
    let plan = await readPlan(db, ownerId);
    if (!plan) {
      await initializeOddsRelayG3Import(db, ownerId, apiKey, options.now);
      plan = await readPlan(db, ownerId);
    }
    if (!plan) throw new Error("ODDSRELAY_G3_PLAN_MISSING_AFTER_INITIALIZE");
    if (plan.phase !== "complete") {
      await runOddsRelayG3ImportStep(db, oddsDb, ownerId, apiKey, options);
      plan = await readPlan(db, ownerId);
    }
    if (!plan) throw new Error("ODDSRELAY_G3_PLAN_MISSING_AFTER_STEP");
    return summary(plan, true);
  }, options.now);
  if (!lease.acquired) {
    return {
      ok: true,
      source: "OddsRelay",
      key_configured: true,
      status: "busy",
      phase: "import",
      last_step_reason: "IMPORT_ALREADY_RUNNING",
      retry_after_seconds: Math.ceil(ODDSRELAY_G3_IMPORT_LEASE_MS / 1000),
    };
  }
  return lease.value;
}

export async function initializeOddsRelayG3Import(
  db: D1DatabaseBinding,
  ownerId: string,
  apiKey: string,
  now = new Date(),
): Promise<Record<string, unknown>> {
  const previousPlan = await readPreviousOddsRelayPlan(db, ownerId);
  const previousTokenSpend = await readPreviousOddsRelayTokenSpend(db, ownerId);
  const builtPlan = await buildPlan(db, ownerId, apiKey, now);
  const plan = migrateOddsRelayG3PlanProgressV6(
    builtPlan as unknown as Record<string, unknown>,
    previousPlan,
  ) as unknown as OddsRelayG3Plan;
  // Preserve already charged pages even when the previous plan predates v5.
  plan.stats.tokens_spent = Math.max(plan.stats.tokens_spent, previousTokenSpend);
  await savePlan(db, plan);
  return summary(plan, true);
}

export async function runOddsRelayG3ImportStep(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  apiKey: string,
  options: { now?: Date; maxPages?: number; maxTokenSpend?: number } = {},
): Promise<Record<string, unknown>> {
  const plan = await readPlan(db, ownerId);
  if (!plan) return { ok: false, status: "not_started", error: "ODDSRELAY_G3_NOT_INITIALIZED" };
  if (plan.phase === "complete") return summary(plan, true);
  const now = options.now ?? new Date();
  const capturedAt = now.toISOString();
  const maxPages = Math.max(1, Math.min(ODDSRELAY_G3_MAX_PAGES_PER_STEP, options.maxPages ?? ODDSRELAY_G3_MAX_PAGES_PER_STEP));
  const maxTokenSpend = Math.max(50, Math.min(ODDSRELAY_G3_MAX_STEP_TOKEN_SPEND, options.maxTokenSpend ?? ODDSRELAY_G3_MAX_STEP_TOKEN_SPEND));
  let pagesThisStep = 0;
  let spendThisStep = 0;
  plan.last_step_reason = null;

  while (pagesThisStep < maxPages && spendThisStep < maxTokenSpend && plan.job_cursor < plan.jobs.length) {
    const job = plan.jobs[plan.job_cursor];
    if (!job) break;
    if (job.complete) {
      plan.job_cursor++;
      continue;
    }
    if (job.is_fallback === true && job.fallback_targets_filtered !== true) {
      job.targets = filterOddsRelayGlobalFallbackTargets(
        job.targets,
        plan.targets_with_complete_triplets,
      );
      job.sport_keys = [...new Set(job.targets.flatMap(target => target.sport_keys))].sort();
      job.fallback_targets_filtered = true;
      if (!job.targets.length || !job.sport_keys.length) {
        // Every target already has a verified local closing triplet. Mark the
        // fallback job complete without a quote request or paid API call.
        job.complete = true;
        plan.job_cursor++;
        plan.last_step_at = capturedAt;
        plan.last_step_reason = "GLOBAL_FALLBACK_SKIPPED_LOCAL_TRIPLETS_COMPLETE";
        await savePlan(db, plan);
        continue;
      }
    }
    const params = new URLSearchParams({
      region: job.region,
      sports: job.sport_keys.join(","),
      date: job.date,
      markets: "h2h",
      bookmakersOnly: "true",
      limit: String(ODDSRELAY_G3_PAGE_LIMIT),
    });
    if (job.cursor) params.set("cursor", job.cursor);
    const path = "/v2/historical/closing?" + params.toString();
    const quote = await fetchOddsRelayJson(apiKey, path + "&quote=true");
    plan.stats.quote_requests++;
    if (!quote.ok) {
      plan.stats.provider_errors++;
      plan.last_step_reason = "QUOTE_" + (quote.error_code ?? "FAILED");
      break;
    }
    const quoteRoot = object(quote.payload) ?? {};
    const cost = Number(quoteRoot["cost"]);
    const remaining = Number(quoteRoot["remaining"]);
    if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(remaining)) {
      plan.last_step_reason = "QUOTE_PRICE_OR_BALANCE_UNAVAILABLE";
      break;
    }
    plan.stats.tokens_remaining = remaining;
    if (remaining - cost < ODDSRELAY_G3_TOKEN_RESERVE) {
      plan.last_step_reason = "TOKEN_RESERVE_PROTECTED";
      break;
    }
    if (cost > maxTokenSpend - spendThisStep) {
      plan.last_step_reason = "STEP_TOKEN_BUDGET_REACHED";
      break;
    }
    const response = await fetchOddsRelayJson(apiKey, path);
    if (!response.ok) {
      plan.stats.provider_errors++;
      plan.last_step_reason = response.error_code === "RATE_LIMITED"
        ? "RATE_LIMITED_RETRY_NEXT_STEP"
        : "CLOSING_" + (response.error_code ?? "FAILED");
      break;
    }
    const events = extractClosingEvents(response.payload);
    plan.stats.events_seen += events.length;
    const identity = diagnoseOddsRelayG3ClosingEventMatches(events, job.targets);
    plan.stats.closing_events_with_id = Number(plan.stats.closing_events_with_id ?? 0) + identity.events_with_id;
    plan.stats.closing_events_with_event_id_alias = Number(plan.stats.closing_events_with_event_id_alias ?? 0) + identity.events_with_event_id_alias;
    plan.stats.closing_events_with_sport_key = Number(plan.stats.closing_events_with_sport_key ?? 0) + identity.events_with_sport_key;
    plan.stats.closing_events_matching_provider_event_id = Number(plan.stats.closing_events_matching_provider_event_id ?? 0) + identity.matching_provider_event_id;
    plan.stats.closing_events_matching_id_and_sport_key = Number(plan.stats.closing_events_matching_id_and_sport_key ?? 0) + identity.matching_id_and_sport_key;
    plan.stats.closing_events_matching_id_sport_and_teams = Number(plan.stats.closing_events_matching_id_sport_and_teams ?? 0) + identity.matching_id_sport_and_teams;
    plan.stats.closing_events_matching_full_identity = Number(plan.stats.closing_events_matching_full_identity ?? 0) + identity.matching_full_identity;
    const marketDiagnostics = diagnoseOddsRelayG3ClosingMarkets(events, job.targets);
    const previousMarketDiagnostics = plan.stats.closing_market_diagnostics ??
      diagnoseOddsRelayG3ClosingMarkets([], []);
    plan.stats.closing_market_diagnostics = previousMarketDiagnostics;
    for (const [key, value] of Object.entries(marketDiagnostics)) {
      previousMarketDiagnostics[key as keyof OddsRelayG3ClosingMarketDiagnostics] += value;
    }
    const parsed = parseOddsRelayG3ClosingEvents(events, job.targets);
    const targetsById = new Map(job.targets.map(target => [target.id, target]));
    const inserted = await persistOddsRelayQuotes(db, oddsDb, job.targets, parsed, capturedAt, job.region, job.date);
    plan.stats.quotes_saved += inserted;
    plan.stats.complete_bookmaker_triplets += parsed.complete_triplets;
    plan.stats.ambiguous_events += parsed.ambiguous_events;
    plan.stats.unmatched_events += parsed.unmatched_events;
    plan.stats.invalid_closing_markets += parsed.invalid_markets;
    plan.stats.events_matched += parsed.matched_targets.length;
    for (const targetId of parsed.matched_targets) {
      if (!plan.targets_with_quotes.includes(targetId)) plan.targets_with_quotes.push(targetId);
      if (!plan.targets_with_complete_triplets.includes(targetId)) plan.targets_with_complete_triplets.push(targetId);
    }
    job.pages++;
    plan.stats.pages_fetched++;
    plan.stats.priced_requests++;
    plan.stats.tokens_spent += cost;
    spendThisStep += cost;
    pagesThisStep++;
    plan.stats.tokens_remaining = remaining - cost;
    const nextCursor = oddsRelayNextCursor(response.payload);
    job.cursor = nextCursor;
    if (!nextCursor) {
      job.complete = true;
      plan.job_cursor++;
    }
    plan.last_step_at = capturedAt;
    plan.last_step_reason = null;
    // Persist each page as its own durable unit. A later timeout resumes at the
    // next provider cursor and never replays already-accepted writes.
    await savePlan(db, plan);
  }

  if (plan.job_cursor >= plan.jobs.length) plan.phase = "complete";
  if (plan.phase === "complete") {
    plan.last_step_reason = "ALL_TARGET_DAY_REGION_JOBS_COMPLETE";
  } else if (!plan.last_step_reason) {
    plan.last_step_reason = pagesThisStep ? "BOUNDED_STEP_COMPLETE" : "NO_PAGE_PROCESSED";
  }
  plan.last_step_at = capturedAt;
  await savePlan(db, plan);
  return summary(plan, true);
}
