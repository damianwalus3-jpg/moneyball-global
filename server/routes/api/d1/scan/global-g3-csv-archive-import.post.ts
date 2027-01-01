import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../../utils/d1-auth";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "../../../../utils/d1-odds-match-mirror";
import { stableOddsQuoteId } from "../../../../utils/d1-odds-identity";
import {
  readGlobalOwnerHistoryRows,
  deduplicateGlobalOwnerG3Targets,
  isEligibleGlobalOwnerHistoryRow,
  GLOBAL_OWNER_G3_MARKET_QUOTE_MAX_AGE_MS,
  type GlobalOwnerHistoryInput,
} from "../../../../utils/d1-global-owner-history-benchmark";
import {
  normalizeG3ArchiveMatchName,
  normalizeG3ArchiveScope,
  isApprovedG3ManualClosingSourceUrl,
  parseG3ArchiveOddsCsv,
  isG3ArchiveKickoffWithinTolerance,
  type G3ArchiveTimeKind,
  type G3ArchiveCsvQuote,
} from "../../../../utils/global-g3-archive-csv-import";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const MAX_IMPORT_TARGETS = 2_500;

type GlobalHistoryTarget = GlobalOwnerHistoryInput & {
  id: string;
  kickoff_at: string;
  country: string;
  competition: string;
  home_team: string;
  away_team: string;
};

function targetDateDay(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : "";
}

function dayDistance(left: string, right: string): number {
  const leftMs = Date.parse(left + "T00:00:00.000Z");
  const rightMs = Date.parse(right + "T00:00:00.000Z");
  if (!Number.isFinite(leftMs) || !Number.isFinite(rightMs)) return Number.POSITIVE_INFINITY;
  return Math.abs(leftMs - rightMs) / 86_400_000;
}

function scopeMatches(imported: string | null, target: string): boolean {
  if (!imported) return true;
  const left = normalizeG3ArchiveScope(imported);
  const right = normalizeG3ArchiveScope(target);
  return Boolean(left && right && (left === right || (left.length >= 5 && right.includes(left)) ||
    (right.length >= 5 && left.includes(right))));
}

function matchArchiveQuote(
  quote: G3ArchiveCsvQuote,
  targets: GlobalHistoryTarget[],
): { target: GlobalHistoryTarget | null; ambiguous: boolean } {
  const home = normalizeG3ArchiveMatchName(quote.home_team);
  const away = normalizeG3ArchiveMatchName(quote.away_team);
  const candidates = targets.filter(target =>
    normalizeG3ArchiveMatchName(target.home_team) === home &&
    normalizeG3ArchiveMatchName(target.away_team) === away &&
    (quote.source_match_kickoff_at
      ? isG3ArchiveKickoffWithinTolerance(quote.source_match_kickoff_at, target.kickoff_at, 4)
      : dayDistance(quote.source_match_day, targetDateDay(target.kickoff_at)) <= 1) &&
    scopeMatches(quote.country, target.country) &&
    scopeMatches(quote.competition, target.competition)
  );
  return {
    target: candidates.length === 1 ? candidates[0]! : null,
    ambiguous: candidates.length > 1,
  };
}

function quoteIdentityTime(timeKind: G3ArchiveTimeKind, timestamp: string | null): string {
  return timeKind === "timestamped" ? String(timestamp ?? "missing-timestamp") : "closing";
}

async function writeArchiveQuoteRows(
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  acceptedRows: Array<{ target: GlobalHistoryTarget; quote: G3ArchiveCsvQuote }>,
  options: {
    timeKind: G3ArchiveTimeKind;
    sourceUrl: string;
    fileName: string;
    importedAt: string;
  },
): Promise<number> {
  const columns = [
    "id", "owner_id", "match_id", "provider", "provider_fixture_id", "bookmaker", "sport",
    "market_group_id", "market_id", "market_name", "selection_id", "selection_label",
    "selection_side", "selection_line", "selection_handicap", "odds", "suspended", "phase",
    "price_timestamp", "provider_polled_at", "captured_at", "raw_quote", "mapped_market", "mapped_selection",
  ];
  const values: Array<Array<string | number | null>> = [];
  for (const accepted of acceptedRows) {
    const { target, quote } = accepted;
    const timeIdentity = quoteIdentityTime(options.timeKind, quote.price_timestamp);
    const fixtureId = target.id + ":" + timeIdentity;
    const providerName = quote.provider.trim();
    const bookmakerName = quote.bookmaker.trim();
    const batchIdentity = options.timeKind === "closing_before_kickoff"
      ? await stableOddsQuoteId({
          provider: providerName,
          fixtureId: target.id + ":" + quote.source_match_day,
          bookmaker: bookmakerName,
          marketGroupId: "manual-csv-closing-batch",
          marketId: options.sourceUrl,
          mappedMarket: "1X2",
          mappedSelection: "BUNDLE",
        })
      : null;
    const selections = [
      { selection: "1", odds: quote.odds_1, label: "1" },
      { selection: "X", odds: quote.odds_x, label: "X" },
      { selection: "2", odds: quote.odds_2, label: "2" },
    ] as const;
    for (const selection of selections) {
      const id = await stableOddsQuoteId({
        provider: providerName,
        fixtureId,
        bookmaker: bookmakerName,
        marketGroupId: options.timeKind + ":" + options.sourceUrl,
        marketId: "full-time-1x2",
        mappedMarket: "1X2",
        mappedSelection: selection.selection,
      });
      values.push([
        id,
        ownerId,
        target.id,
        providerName,
        quote.source_match_id ?? target.external_id ?? target.id,
        bookmakerName,
        "soccer",
        options.timeKind + ":" + options.sourceUrl,
        "full-time-1x2",
        options.timeKind === "closing_before_kickoff" ? "1X2 · closing archive" : "1X2 · timestamped archive",
        selection.selection,
        selection.label,
        selection.label,
        null,
        null,
        selection.odds,
        0,
        "prematch",
        options.timeKind === "timestamped" ? quote.price_timestamp : null,
        null,
        null,
        JSON.stringify({
          import_method: "manual_user_csv",
          provider: providerName,
          bookmaker: bookmakerName,
          source_url: options.sourceUrl,
          source_file_name: options.fileName,
          source_row_number: quote.row_number,
          source_match_id: quote.source_match_id,
          source_match_date: quote.source_match_date,
          source_match_kickoff_at: quote.source_match_kickoff_at ?? null,
          source_country: quote.country,
          source_competition: quote.competition,
          source_home_team: quote.home_team,
          source_away_team: quote.away_team,
          price_time_kind: options.timeKind,
          closing_before_kickoff_verified: options.timeKind === "closing_before_kickoff",
          closing_batch_id: batchIdentity,
          price_timestamp: quote.price_timestamp,
          imported_at: options.importedAt,
          odds_selection: selection.selection,
          raw_row: quote.raw_row,
        }),
        "1X2",
        selection.selection,
      ]);
    }
  }

  const statements: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
  for (let offset = 0; offset < values.length; offset += 4) {
    const chunk = values.slice(offset, offset + 4);
    const placeholders = chunk.map(() => "(" + columns.map(() => "?").join(",") + ")").join(",");
    statements.push(oddsDb.prepare(
      "INSERT INTO provider_odds (" + columns.join(",") + ") VALUES " + placeholders +
      " ON CONFLICT(id) DO NOTHING",
    ).bind(...chunk.flat()));
  }
  let insertedRows = 0;
  for (let offset = 0; offset < statements.length; offset += 20) {
    const batch = statements.slice(offset, offset + 20);
    const results = await oddsDb.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("GLOBAL_G3_CSV_ODDS_INSERT_FAILED");
    }
    insertedRows += results.reduce((sum, result) =>
      sum + Math.max(0, Number(result.meta?.changes ?? 0)), 0);
  }
  return insertedRows;
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const environment = getD1Environment(request);
  const db = environment?.DB;
  const oddsDb = environment?.ODDS;
  if (!db || !oddsDb) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const input = await parseJson<{
      csv?: string;
      provider?: string;
      bookmaker?: string;
      source_url?: string;
      file_name?: string;
      time_kind?: string;
      source_country?: string;
      source_competition?: string;
      confirmed_closing_semantics?: boolean;
    }>(request);
    if (!input || typeof input.csv !== "string") {
      return jsonResponse({ ok: false, error: "CSV_BODY_REQUIRED" }, 400);
    }
    const timeKind = String(input.time_kind ?? "") as G3ArchiveTimeKind;
    if (timeKind === "closing_before_kickoff" && input.confirmed_closing_semantics !== true) {
      return jsonResponse({ ok: false, error: "CLOSING_SEMANTICS_CONFIRMATION_REQUIRED" }, 400);
    }
    if (timeKind !== "timestamped" && timeKind !== "closing_before_kickoff") {
      return jsonResponse({ ok: false, error: "CSV_TIME_KIND_INVALID" }, 400);
    }
    const sourceUrl = String(input.source_url ?? "").trim();
    if (
      timeKind === "closing_before_kickoff" &&
      !isApprovedG3ManualClosingSourceUrl(sourceUrl)
    ) {
      return jsonResponse({
        ok: false,
        error: "CSV_CLOSING_SOURCE_NOT_APPROVED",
        message: "Closing-only imports are accepted only from league-specific Footiqo or Bet-Done archive pages. Other sources must provide original per-row timestamps.",
      }, 400);
    }
    const provider = String(input.provider ?? "").trim();
    const bookmaker = String(input.bookmaker ?? "").trim();
    const fileName = String(input.file_name ?? "uploaded-archive.csv").trim().slice(0, 160);
    const parsed = parseG3ArchiveOddsCsv(input.csv, {
      provider,
      bookmaker,
      sourceUrl,
      fileName,
      timeKind,
      ...(String(input.source_country ?? "").trim()
        ? { sourceCountry: String(input.source_country).trim() }
        : {}),
      ...(String(input.source_competition ?? "").trim()
        ? { sourceCompetition: String(input.source_competition).trim() }
        : {}),
    });
    if (!parsed.quotes.length) {
      return jsonResponse({
        ok: false,
        error: "CSV_HAS_NO_VALID_1X2_ROWS",
        rejected_rows: parsed.rejected_rows.length,
        rejected_samples: parsed.rejected_rows.slice(0, 12),
      }, 422);
    }

    const now = new Date();
    const importedAt = now.toISOString();
    const historyPage = await readGlobalOwnerHistoryRows(db, user.id, HISTORY_START_AT, importedAt);
    const sourceRows = historyPage.rows;
    if (historyPage.source_rows_truncated) {
      return jsonResponse({
        ok: false,
        error: "GLOBAL_G3_OWNER_HISTORY_TRUNCATED",
        source_rows: sourceRows.length,
        pages_fetched: historyPage.pages_fetched,
      }, 409);
    }
    const targets = deduplicateGlobalOwnerG3Targets(sourceRows.filter(isEligibleGlobalOwnerHistoryRow)) as GlobalHistoryTarget[];
    if (!targets.length) return jsonResponse({ ok: false, error: "GLOBAL_G3_NO_ELIGIBLE_HISTORY_TARGETS" }, 409);

    let matchedRows = 0;
    let unmatchedRows = 0;
    let ambiguousRows = 0;
    let invalidTimestampRows = 0;
    let insertedQuotes = 0;
    const matchedTargets = new Map<string, GlobalHistoryTarget>();
    const acceptedRows: Array<{ target: GlobalHistoryTarget; quote: G3ArchiveCsvQuote }> = [];
    for (const quote of parsed.quotes) {
      const match = matchArchiveQuote(quote, targets);
      if (!match.target) {
        if (match.ambiguous) ambiguousRows += 1;
        else unmatchedRows += 1;
        continue;
      }
      if (timeKind === "timestamped") {
        const timestamp = Date.parse(String(quote.price_timestamp ?? ""));
        const kickoff = Date.parse(match.target.kickoff_at);
        const age = kickoff - timestamp;
        if (!Number.isFinite(timestamp) || !Number.isFinite(kickoff) ||
            age < 0 || age > GLOBAL_OWNER_G3_MARKET_QUOTE_MAX_AGE_MS) {
          invalidTimestampRows += 1;
          continue;
        }
      }
      matchedRows += 1;
      matchedTargets.set(match.target.id, match.target);
      acceptedRows.push({ target: match.target, quote });
      if (matchedTargets.size > MAX_IMPORT_TARGETS) {
        return jsonResponse({ ok: false, error: "CSV_MATCH_LIMIT_EXCEEDED", max_targets: MAX_IMPORT_TARGETS }, 413);
      }
    }
    if (!acceptedRows.length) {
      return jsonResponse({
        ok: false,
        error: "CSV_NO_UNAMBIGUOUS_GLOBAL_TARGET_MATCHES",
        parsed_rows: parsed.quotes.length,
        unmatched_rows: unmatchedRows,
        ambiguous_rows: ambiguousRows,
        invalid_timestamp_rows: invalidTimestampRows,
        rejected_rows: parsed.rejected_rows.length,
        rejected_samples: parsed.rejected_rows.slice(0, 12),
      }, 422);
    }

    const mirrors: D1OddsMirrorMatch[] = [...matchedTargets.values()].map(target => ({
      id: target.id,
      owner_id: user.id,
      external_id: String(target.external_id ?? target.id),
      source: String(target.source ?? "API-Football-Global-History"),
      competition: target.competition,
      country: target.country,
      gender: String(target.gender ?? "men"),
      home_team: target.home_team,
      away_team: target.away_team,
      kickoff_at: target.kickoff_at,
      kickoff_date: target.kickoff_at.slice(0, 10),
      status: "finished",
    }));
    await mirrorD1MatchesToOdds(db, oddsDb, mirrors, importedAt);

    insertedQuotes = await writeArchiveQuoteRows(
      oddsDb,
      user.id,
      acceptedRows,
      { timeKind, sourceUrl, fileName, importedAt },
    );

    return jsonResponse({
      ok: true,
      diagnostic_only: true,
      provider_requests_made: 0,
      owner_targets_checked: targets.length,
      csv_rows_parsed: parsed.quotes.length,
      csv_rows_matched: matchedRows,
      unique_matches_linked: matchedTargets.size,
      unmatched_rows: unmatchedRows,
      ambiguous_rows: ambiguousRows,
      invalid_timestamp_rows: invalidTimestampRows,
      parser_rejected_rows: parsed.rejected_rows.length,
      parser_rejected_samples: parsed.rejected_rows.slice(0, 12),
      quotes_inserted: insertedQuotes,
      quotes_not_inserted_as_already_present: Math.max(0, acceptedRows.length * 3 - insertedQuotes),
      provider: provider,
      bookmaker: bookmaker,
      source_url: sourceUrl,
      time_kind: timeKind,
      note: timeKind === "closing_before_kickoff"
        ? "Imported as source-declared closing prices; no snapshot timestamp was fabricated."
        : "Imported with original source quote timestamps.",
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (detail.startsWith("CSV_") || detail.startsWith("GLOBAL_G3_")) {
      return jsonResponse({ ok: false, error: detail }, 422);
    }
    return jsonResponse({ ok: false, error: "GLOBAL_G3_CSV_ARCHIVE_IMPORT_FAILED" }, 500);
  }
});
