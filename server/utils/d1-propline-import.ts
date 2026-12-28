import type { D1DatabaseBinding } from "./d1-auth";
import { runD1StatementBatches } from "./d1-write-batches";
import { stableGlobalPrematchQuoteSnapshotId, stableOddsQuoteId } from "./d1-odds-identity";
import { isGlobalG3FinalSixHourPrematchSnapshot } from "./d1-global-prematch-snapshot";
import { isUpcomingPreMatchFixture } from "./api-football-team-matching";
import {
  diagnosePropLineSportCoverage,
  parsePropLineBulkOdds,
  selectPropLineSportKeys,
  listActivePropLineSoccerCatalog,
  type PropLineFixtureScope,
  type PropLineTarget,
} from "./d1-propline";

export type PropLineImportStats = {
  status: "imported" | "no_key" | "no_quotes" | "no_supported_scope" | "provider_error";
  requests: number;
  sports_checked: number;
  provider_fixtures: number;
  matched_fixtures: number;
  fixtures_with_quotes: number;
  quotes_saved: number;
  bookmakers_with_quotes: number;
  bookmaker_names: string[];
  available_soccer_sport_catalog: Array<{ key: string; title: string }>;
  unsupported_scopes: Array<{
    country: string;
    competition: string;
    fixture_count: number;
    reason: "competition_not_mapped" | "sport_not_active";
    candidate_sport_keys: string[];
  }>;
  error?: string;
};

const PROPLINE_BASE_URL = "https://api.prop-line.com/v1";

function propLineRateLimitDelay(): Promise<void> {
  // Free tier sustains five requests per second; stay at four per second.
  return new Promise(resolve => setTimeout(resolve, 250));
}

async function fetchPropLinePayload(path: string, apiKey: string): Promise<unknown> {
  const response = await fetch(PROPLINE_BASE_URL + path, {
    headers: {
      Accept: "application/json",
      "X-API-Key": apiKey,
    },
    signal: AbortSignal.timeout(20_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || payload == null) {
    // Never echo request URLs, headers or credentials into the scan summary.
    throw new Error("PROPLINE_HTTP_" + response.status);
  }
  return payload;
}

function proplineList(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    for (const key of ["events", "sports", "data", "results"]) {
      if (Array.isArray(row[key])) return (row[key] as unknown[]).filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item),
      );
    }
  }
  return [];
}

/**
 * Optional GLOBAL-only odds fallback. PropLine's free tier supplies bulk soccer
 * odds with a published 1,000-request/day cap. We make one bulk request per
 * supported competition, honour source timestamps, and never query the browser
 * or expose the API key. No historic line-history endpoint is used on Free.
 */
export async function importD1PropLineOdds(
  apiKey: string,
  matches: PropLineTarget[],
  oddsDb: D1DatabaseBinding,
  discoverCatalogWhenEmpty = false,
  fixtureScope: PropLineFixtureScope = "global",
): Promise<PropLineImportStats> {
  const empty: PropLineImportStats = {
    status: "no_quotes",
    requests: 0,
    sports_checked: 0,
    provider_fixtures: 0,
    matched_fixtures: 0,
    fixtures_with_quotes: 0,
    quotes_saved: 0,
    bookmakers_with_quotes: 0,
    bookmaker_names: [],
    available_soccer_sport_catalog: [],
    unsupported_scopes: [],
  };
  if (!apiKey.trim()) return { ...empty, status: "no_key" };
  const eligibleMatches = matches.filter(match => isUpcomingPreMatchFixture(match.status, match.kickoff_at));
  if (!eligibleMatches.length && !discoverCatalogWhenEmpty) return empty;

  let requests = 0;
  try {
    const sportsPayload = await fetchPropLinePayload("/sports", apiKey);
    requests++;
    const sports = proplineList(sportsPayload).map(row => ({
      key: String(row["key"] ?? ""),
      ...(typeof row["title"] === "string" ? { title: row["title"] } : {}),
      active: row["active"] !== false,
    }));
    const unsupportedScopes = diagnosePropLineSportCoverage(sports, eligibleMatches, fixtureScope);
    const availableSoccerSportCatalog = listActivePropLineSoccerCatalog(sports);
    const bySport = selectPropLineSportKeys(sports, eligibleMatches, fixtureScope);
    if (!bySport.size) {
      return {
        ...empty,
        status: "no_supported_scope",
        requests,
        available_soccer_sport_catalog: availableSoccerSportCatalog,
        unsupported_scopes: unsupportedScopes,
      };
    }

    const columns = [
      "id", "owner_id", "match_id", "provider", "provider_fixture_id", "bookmaker",
      "sport", "market_group_id", "market_id", "market_name", "selection_id",
      "selection_label", "selection_side", "selection_line", "selection_handicap",
      "odds", "suspended", "phase", "price_timestamp", "provider_polled_at",
      "captured_at", "raw_quote", "mapped_market", "mapped_selection",
    ];
    const statements: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
    const immutableSnapshotStatements: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
    const matchedTargets = new Set<string>();
    const quoteFixtures = new Set<string>();
    const bookmakerNames = new Set<string>();
    let providerFixtures = 0;
    let quoteCount = 0;
    let sportsChecked = 0;

    for (const [sportKey, sportTargets] of bySport.entries()) {
      await propLineRateLimitDelay();
      // The endpoint is a one-call bulk snapshot for all upcoming games in the
      // competition. A 30-minute server freshness filter avoids pulling stale boards.
      const payload = await fetchPropLinePayload(
        "/sports/" + encodeURIComponent(sportKey) + "/odds?markets=h2h,double_chance,totals,both_teams_to_score&max_age=1800",
        apiKey,
      );
      requests++;
      sportsChecked++;
      const capturedAt = new Date().toISOString();
      const parsed = parsePropLineBulkOdds(payload, sportTargets, sportKey, Date.parse(capturedAt));
      const events = proplineList(payload);
      providerFixtures += events.length;
      for (const quote of parsed) {
        const match = sportTargets.find(row => row.id === quote.matchId);
        if (!match) continue;
        const id = await stableOddsQuoteId({
          provider: "PropLine",
          fixtureId: quote.fixtureId,
          bookmaker: quote.bookmaker,
          marketGroupId: quote.marketId,
          marketId: quote.marketId,
          mappedMarket: quote.mappedMarket,
          mappedSelection: quote.selection,
        });
        const rawQuote = JSON.stringify({
          source: "PropLine free soccer odds API",
          source_url: "https://prop-line.com/soccer-odds-api",
          fixture_scope: fixtureScope,
          evidence_window: "last_6h_before_kickoff",
          sport_key: quote.sportKey,
          event_id: quote.fixtureId,
          bookmaker_key: quote.bookmakerKey,
          bookmaker: quote.bookmaker,
          market_key: quote.raw["market_key"] ?? quote.marketId,
          market_id: quote.marketId,
          mapped_market: quote.mappedMarket,
          selection: quote.selection,
          source_timestamps: quote.raw,
          observed_at: capturedAt,
          archive_policy: fixtureScope === "global" && quote.mappedMarket === "1X2"
            ? "FIRST_CONFIRMED_PREMATCH_SNAPSHOT"
            : "REFRESHABLE_LIVE_MARKET_CACHE_ONLY",
        });
        statements.push(oddsDb.prepare(
          "INSERT INTO provider_odds (" + columns.join(",") + ") VALUES (" +
            columns.map(() => "?").join(",") + ") " +
            "ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,match_id=excluded.match_id," +
            "provider_fixture_id=excluded.provider_fixture_id,bookmaker=excluded.bookmaker," +
            "market_name=excluded.market_name,selection_id=excluded.selection_id," +
            "selection_label=excluded.selection_label,selection_side=excluded.selection_side," +
            "odds=excluded.odds,suspended=excluded.suspended,phase=excluded.phase," +
            "price_timestamp=excluded.price_timestamp,provider_polled_at=excluded.provider_polled_at," +
            "captured_at=excluded.captured_at,raw_quote=excluded.raw_quote," +
            "mapped_market=excluded.mapped_market,mapped_selection=excluded.mapped_selection",
        ).bind(
          id, match.owner_id, match.id, "PropLine", quote.fixtureId, quote.bookmaker,
          "soccer", quote.marketId, quote.marketId, quote.marketName,
          quote.selectionId, quote.selectionLabel, quote.selection, null, null,
          quote.odds, 0, "prematch", quote.priceTimestamp, capturedAt, capturedAt,
          rawQuote, quote.mappedMarket, quote.selection,
        ));
        // G3 calibration is explicitly a 1X2 evidence gate. Other markets are
        // saved for live analysis/EV, but cannot enter the 1X2 immutable sample.
        const finalSixHourSnapshotEligible = fixtureScope === "global" &&
          quote.mappedMarket === "1X2" &&
          isGlobalG3FinalSixHourPrematchSnapshot({
          kickoff_at: String(match.kickoff_at ?? ""),
          price_timestamp: quote.priceTimestamp,
          provider_polled_at: capturedAt,
          captured_at: capturedAt,
        });
        if (finalSixHourSnapshotEligible) {
          const snapshotId = await stableGlobalPrematchQuoteSnapshotId({
            ownerId: match.owner_id,
            matchId: match.id,
            provider: "PropLine",
            fixtureId: quote.fixtureId,
            bookmaker: quote.bookmaker,
            marketGroupId: quote.marketId,
            marketId: quote.marketId,
            mappedMarket: quote.mappedMarket,
            mappedSelection: quote.selection,
          });
          // One immutable quote is retained only after the provider's source
          // timestamp enters the final six-hour window before kickoff. Earlier
          // board observations stay in the refreshable cache, so they cannot
          // occupy the unique G3 evidence key and block a valid closing-window sample.
          immutableSnapshotStatements.push(oddsDb.prepare(
            "INSERT OR IGNORE INTO global_prematch_quote_snapshots_v2 (" +
              "snapshot_id,owner_id,match_id,provider,provider_fixture_id,bookmaker,odds,suspended,phase," +
              "price_timestamp,provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection,snapshot_window" +
            ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          ).bind(
            snapshotId, match.owner_id, match.id, "PropLine", quote.fixtureId, quote.bookmaker,
            quote.odds, 0, "prematch", quote.priceTimestamp, capturedAt, capturedAt,
            rawQuote, quote.mappedMarket, quote.selection, "FINAL_6H_PREMATCH",
          ));
        }
        matchedTargets.add(match.id);
        quoteFixtures.add(match.id);
        bookmakerNames.add(quote.bookmaker);
        quoteCount++;
      }
    }

    await runD1StatementBatches(
      oddsDb,
      [...statements, ...immutableSnapshotStatements],
      { batchSize: 40, pauseMs: 100, operationName: "global_propline_quotes_and_final6h_snapshots" },
    );
    return {
      status: quoteCount > 0 ? "imported" : "no_quotes",
      requests,
      sports_checked: sportsChecked,
      provider_fixtures: providerFixtures,
      matched_fixtures: matchedTargets.size,
      fixtures_with_quotes: quoteFixtures.size,
      quotes_saved: quoteCount,
      bookmakers_with_quotes: bookmakerNames.size,
      bookmaker_names: [...bookmakerNames].sort(),
      available_soccer_sport_catalog: availableSoccerSportCatalog,
      unsupported_scopes: unsupportedScopes,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "PROPLINE_PROVIDER_ERROR";
    return {
      ...empty,
      status: "provider_error",
      requests,
      error: /^PROPLINE_(?:HTTP_\d+|PROVIDER_ERROR)$/.test(message) ? message : "PROPLINE_PROVIDER_ERROR",
    };
  }
}

