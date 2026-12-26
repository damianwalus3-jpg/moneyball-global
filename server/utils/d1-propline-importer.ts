import type { D1DatabaseBinding } from "./d1-auth";
import { runD1StatementBatches } from "./d1-write-batches";
import { stableOddsQuoteId } from "./d1-odds-identity";
import { isUpcomingPreMatchFixture } from "./api-football-team-matching";
import {
  diagnosePropLineSportCoverage,
  parsePropLineBulkOdds,
  selectPropLineSportKeys,
  type PropLineTarget,
  type PropLineScopeDiagnostic,
} from "./d1-propline";

export interface D1GlobalPropLineImportStats {
  status: "imported" | "no_key" | "no_quotes" | "no_supported_scope" | "provider_error";
  requests: number;
  sports_checked: number;
  sports_total: number;
  sports_selected: number;
  next_sport_cursor: number;
  provider_fixtures: number;
  matched_fixtures: number;
  fixtures_with_quotes: number;
  quotes_saved: number;
  bookmakers_with_quotes: number;
  bookmaker_names: string[];
  unsupported_scopes: PropLineScopeDiagnostic[];
  error?: string;
}

export interface D1GlobalPropLineImportOptions {
  /** Maximum provider competition bulk calls in this step; omit for interactive scans. */
  max_sport_keys?: number;
  /** Persisted round-robin cursor across scheduled steps. */
  sport_cursor?: number;
}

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

export function selectD1GlobalPropLineSportBatch<T>(
  entries: Array<[string, T]>,
  maxSportKeys: number,
  cursor: number,
): { entries: Array<[string, T]>; start_cursor: number; next_cursor: number } {
  if (!entries.length) return { entries: [], start_cursor: 0, next_cursor: 0 };
  const safeMax = Number.isSafeInteger(maxSportKeys) && maxSportKeys > 0
    ? Math.min(20, maxSportKeys)
    : entries.length;
  const start = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor % entries.length : 0;
  const count = Math.min(safeMax, entries.length);
  const selected = Array.from({ length: count }, (_, index) => entries[(start + index) % entries.length]!);
  return {
    entries: selected,
    start_cursor: start,
    next_cursor: (start + count) % entries.length,
  };
}

function emptyStats(status: D1GlobalPropLineImportStats["status"] = "no_quotes"): D1GlobalPropLineImportStats {
  return {
    status,
    requests: 0,
    sports_checked: 0,
    sports_total: 0,
    sports_selected: 0,
    next_sport_cursor: 0,
    provider_fixtures: 0,
    matched_fixtures: 0,
    fixtures_with_quotes: 0,
    quotes_saved: 0,
    bookmakers_with_quotes: 0,
    bookmaker_names: [],
    unsupported_scopes: [],
  };
}

/**
 * GLOBAL-only, server-side PropLine importer shared by manual scans and the
 * scheduled quote refresh. Free tier uses one /sports catalogue read and one
 * bulk h2h 1X2 request per active competition. A scheduler supplies a bounded
 * rotating cursor; an interactive scan may inspect all eligible competitions.
 *
 * It preserves the provider timestamps and only writes exact ordered fixture
 * matches with a complete bookmaker 1/X/2 triplet. It never writes history,
 * live prices, European fixtures or predictions/coupons.
 */
export async function importD1GlobalPropLineQuotes(
  apiKey: string,
  matches: PropLineTarget[],
  oddsDb: D1DatabaseBinding,
  options: D1GlobalPropLineImportOptions = {},
): Promise<D1GlobalPropLineImportStats> {
  const empty = emptyStats();
  if (!apiKey.trim()) return emptyStats("no_key");
  const eligibleMatches = matches.filter(match => isUpcomingPreMatchFixture(match.status, match.kickoff_at));
  if (!eligibleMatches.length) return empty;

  let requests = 0;
  try {
    const sportsPayload = await fetchPropLinePayload("/sports", apiKey);
    requests++;
    const sports = proplineList(sportsPayload).map(row => ({
      key: String(row["key"] ?? ""),
      ...(typeof row["title"] === "string" ? { title: row["title"] } : {}),
      active: row["active"] !== false,
    }));
    const unsupportedScopes = diagnosePropLineSportCoverage(sports, eligibleMatches);
    const bySport = selectPropLineSportKeys(sports, eligibleMatches);
    const allEntries = [...bySport.entries()];
    if (!allEntries.length) {
      return {
        ...emptyStats("no_supported_scope"),
        requests,
        unsupported_scopes: unsupportedScopes,
      };
    }

    const total = allEntries.length;
    const selectedBatch = selectD1GlobalPropLineSportBatch(
      allEntries,
      Number(options.max_sport_keys ?? total),
      Number(options.sport_cursor ?? 0),
    );
    const selectedEntries = selectedBatch.entries;
    const selectedCount = selectedEntries.length;
    const nextCursor = selectedBatch.next_cursor;

    const columns = [
      "id", "owner_id", "match_id", "provider", "provider_fixture_id", "bookmaker",
      "sport", "market_group_id", "market_id", "market_name", "selection_id",
      "selection_label", "selection_side", "selection_line", "selection_handicap",
      "odds", "suspended", "phase", "price_timestamp", "provider_polled_at",
      "captured_at", "raw_quote", "mapped_market", "mapped_selection",
    ];
    const statements: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
    const matchedTargets = new Set<string>();
    const quoteFixtures = new Set<string>();
    const bookmakerNames = new Set<string>();
    let providerFixtures = 0;
    let quoteCount = 0;
    let sportsChecked = 0;

    for (const [sportKey, sportTargets] of selectedEntries) {
      await propLineRateLimitDelay();
      // PropLine limits the response to source snapshots seen within 30 minutes.
      const payload = await fetchPropLinePayload(
        "/sports/" + encodeURIComponent(sportKey) + "/odds?markets=h2h&max_age=1800",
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
          mappedMarket: "1X2",
          mappedSelection: quote.selection,
        });
        const rawQuote = JSON.stringify({
          source: "PropLine free soccer odds API",
          source_url: "https://prop-line.com/soccer-odds-api",
          sport_key: quote.sportKey,
          event_id: quote.fixtureId,
          bookmaker_key: quote.bookmakerKey,
          bookmaker: quote.bookmaker,
          market_key: quote.marketId,
          selection: quote.selection,
          source_timestamps: quote.raw,
          observed_at: capturedAt,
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
          rawQuote, "1X2", quote.selection,
        ));
        matchedTargets.add(match.id);
        quoteFixtures.add(match.id);
        bookmakerNames.add(quote.bookmaker);
        quoteCount++;
      }
    }

    await runD1StatementBatches(oddsDb, statements, { batchSize: 40, pauseMs: 100 });
    return {
      status: quoteCount > 0 ? "imported" : "no_quotes",
      requests,
      sports_checked: sportsChecked,
      sports_total: total,
      sports_selected: selectedCount,
      next_sport_cursor: nextCursor,
      provider_fixtures: providerFixtures,
      matched_fixtures: matchedTargets.size,
      fixtures_with_quotes: quoteFixtures.size,
      quotes_saved: quoteCount,
      bookmakers_with_quotes: bookmakerNames.size,
      bookmaker_names: [...bookmakerNames].sort(),
      unsupported_scopes: unsupportedScopes,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "PROPLINE_PROVIDER_ERROR";
    return {
      ...emptyStats("provider_error"),
      requests,
      error: /^PROPLINE_(?:HTTP_\d+|PROVIDER_ERROR)$/.test(message) ? message : "PROPLINE_PROVIDER_ERROR",
    };
  }
}
