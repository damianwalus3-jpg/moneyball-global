import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { stableOddsQuoteId } from "./d1-odds-identity";
import { mirrorD1MatchesToOdds, type D1OddsMirrorMatch } from "./d1-odds-match-mirror";
import {
  buildGlobalOwnerHistoryQuery,
  deduplicateGlobalOwnerG3Targets,
  isEligibleGlobalOwnerHistoryRow,
  GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
  type GlobalOwnerHistoryInput,
} from "./d1-global-owner-history-benchmark";
import {
  normalizeG3ArchiveMatchName,
  normalizeG3ArchiveScope,
  parseG3ArchiveOddsCsv,
  type G3ArchiveCsvQuote,
} from "./global-g3-archive-csv-import";

export const TIPSAUDIT_G3_CSV_URL =
  "https://raw.githubusercontent.com/tipsaudit/track-record-public/main/datasets/tipsaudit-predictions-all.csv";
export const TIPSAUDIT_G3_SOURCE_URL = TIPSAUDIT_G3_CSV_URL;
export const TIPSAUDIT_G3_IMPORT_DATASET_PREFIX = "tipsaudit_cc_by_g3_v1:";

const TIPSAUDIT_PROVIDER = "TipsAudit CC-BY-4.0";
const TIPSAUDIT_BOOKMAKER = "Pinnacle";
const SOURCE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_MATCH_KICKOFF_DELTA_MS = 12 * 60 * 60 * 1000;
const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const MAX_LINKED_TARGETS = 2_500;

interface ImportState {
  status?: string;
  source_file_sha256?: string;
  source_etag?: string | null;
  next_check_at?: string;
  source_rows_parsed?: number;
  source_rows_rejected?: number;
  source_rows_matched?: number;
  unique_matches_linked?: number;
  unmatched_rows?: number;
  ambiguous_rows?: number;
  quotes_inserted?: number;
  provider?: string;
  bookmaker?: string;
  license?: string;
  updated_at?: string;
}

type GlobalHistoryTarget = GlobalOwnerHistoryInput & {
  id: string;
  kickoff_at: string;
  country: string;
  competition: string;
  home_team: string;
  away_team: string;
};

function parseImportState(value: string | null | undefined): ImportState {
  try {
    const parsed: unknown = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as ImportState
      : {};
  } catch {
    return {};
  }
}

async function saveImportState(
  db: D1DatabaseBinding,
  ownerId: string,
  state: ImportState,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const dataset = TIPSAUDIT_G3_IMPORT_DATASET_PREFIX + ownerId;
  const status = String(state.status ?? "unknown").slice(0, 40);
  const payload = { ...state, updated_at: updatedAt };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
    "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
    "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    dataset,
    JSON.stringify(payload),
    Number(state.quotes_inserted ?? 0),
    Number(state.source_rows_matched ?? 0),
    status,
    updatedAt,
  ).run();
  if (!result.success) throw new Error("TIPSAUDIT_G3_IMPORT_STATE_SAVE_FAILED");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeCompetitionScope(value: string, country: string): string {
  let competition = normalizeG3ArchiveScope(value);
  const normalizedCountry = normalizeG3ArchiveScope(country);
  if (!competition || !normalizedCountry) return "";
  const prefixes = [normalizedCountry + " "];
  for (const prefix of prefixes) {
    if (competition.startsWith(prefix)) competition = competition.slice(prefix.length).trim();
  }
  const suffixes = [
    " " + normalizedCountry,
    " of " + normalizedCountry,
    " (" + normalizedCountry + ")",
  ];
  for (const suffix of suffixes) {
    if (competition.endsWith(suffix)) competition = competition.slice(0, -suffix.length).trim();
  }
  return competition;
}

function scopesMatch(importedCountry: string | null, target: GlobalHistoryTarget, importedCompetition: string | null): boolean {
  if (!importedCountry || !importedCompetition) return false;
  const quoteCountry = normalizeG3ArchiveScope(importedCountry);
  const targetCountry = normalizeG3ArchiveScope(target.country);
  if (!quoteCountry || quoteCountry !== targetCountry) return false;
  return normalizeCompetitionScope(importedCompetition, importedCountry) ===
    normalizeCompetitionScope(target.competition, target.country);
}

/**
 * The public CC-BY dataset has full 1/X/2 Pinnacle closing prices but does not
 * provide a per-price timestamp. Its documentation defines pin_close_* as the
 * last Pinnacle prices held from before kick-off. Match linkage is deliberately
 * strict: exact ordered team names, same country/competition and <=12h kickoff
 * difference. Multiple candidates and team-reversed rows are never imported.
 */
export function findUniqueTipsAuditTarget(
  quote: G3ArchiveCsvQuote,
  targets: GlobalHistoryTarget[],
): { target: GlobalHistoryTarget | null; ambiguous: boolean } {
  const home = normalizeG3ArchiveMatchName(quote.home_team);
  const away = normalizeG3ArchiveMatchName(quote.away_team);
  const quoteKickoff = Date.parse(quote.source_match_date);
  if (!Number.isFinite(quoteKickoff)) return { target: null, ambiguous: false };
  const candidates = targets.filter(target => {
    const targetKickoff = Date.parse(target.kickoff_at);
    return normalizeG3ArchiveMatchName(target.home_team) === home &&
      normalizeG3ArchiveMatchName(target.away_team) === away &&
      Math.abs(targetKickoff - quoteKickoff) <= MAX_MATCH_KICKOFF_DELTA_MS &&
      scopesMatch(quote.country, target, quote.competition);
  });
  return {
    target: candidates.length === 1 ? candidates[0]! : null,
    ambiguous: candidates.length > 1,
  };
}

function targetAsOddsMatch(ownerId: string, target: GlobalHistoryTarget): D1OddsMirrorMatch {
  return {
    id: target.id,
    owner_id: ownerId,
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
  };
}

async function writeTipsAuditClosingTriplets(
  oddsDb: D1DatabaseBinding,
  ownerId: string,
  acceptedRows: Array<{ target: GlobalHistoryTarget; quote: G3ArchiveCsvQuote }>,
  sourceFileSha256: string,
  sourceEtag: string | null,
  importedAt: string,
): Promise<number> {
  const columns = [
    "id", "owner_id", "match_id", "provider", "provider_fixture_id", "bookmaker", "sport",
    "market_group_id", "market_id", "market_name", "selection_id", "selection_label",
    "selection_side", "selection_line", "selection_handicap", "odds", "suspended", "phase",
    "price_timestamp", "provider_polled_at", "captured_at", "raw_quote", "mapped_market", "mapped_selection",
  ];
  const values: Array<Array<string | number | null>> = [];
  for (const { target, quote } of acceptedRows) {
    const fixtureKey = target.id + ":tipsaudit-cc-by-4.0";
    const marketGroupId = "tipsaudit-cc-by-4.0:closing:" + sourceFileSha256;
    const batchId = await stableOddsQuoteId({
      provider: TIPSAUDIT_PROVIDER,
      fixtureId: fixtureKey,
      bookmaker: TIPSAUDIT_BOOKMAKER,
      marketGroupId: "tipsaudit-cc-by-4.0:closing-batch",
      marketId: "full-time-1x2",
      mappedMarket: "1X2",
      mappedSelection: "BUNDLE",
    });
    const selections = [
      { selection: "1", odds: quote.odds_1 },
      { selection: "X", odds: quote.odds_x },
      { selection: "2", odds: quote.odds_2 },
    ] as const;
    for (const selection of selections) {
      // The fixture/provider/bookmaker/market identity is stable across public
      // dataset refreshes. INSERT DO NOTHING freezes the first accepted close.
      const id = await stableOddsQuoteId({
        provider: TIPSAUDIT_PROVIDER,
        fixtureId: fixtureKey,
        bookmaker: TIPSAUDIT_BOOKMAKER,
        marketGroupId: "tipsaudit-cc-by-4.0:closing",
        marketId: "full-time-1x2",
        mappedMarket: "1X2",
        mappedSelection: selection.selection,
      });
      values.push([
        id,
        ownerId,
        target.id,
        TIPSAUDIT_PROVIDER,
        quote.source_match_id ?? target.external_id ?? target.id,
        TIPSAUDIT_BOOKMAKER,
        "soccer",
        marketGroupId,
        "full-time-1x2",
        "1X2 · TipsAudit Pinnacle closing",
        selection.selection,
        selection.selection,
        selection.selection,
        null,
        null,
        selection.odds,
        0,
        "prematch",
        null,
        null,
        null,
        JSON.stringify({
          import_method: "tipsaudit_cc_by_csv",
          license: "CC-BY-4.0",
          attribution: "TipsAudit · https://tipsaudit.com",
          provider: TIPSAUDIT_PROVIDER,
          bookmaker: TIPSAUDIT_BOOKMAKER,
          source_url: TIPSAUDIT_G3_SOURCE_URL,
          source_file_name: "tipsaudit-predictions-all.csv",
          source_file_sha256: sourceFileSha256,
          source_etag: sourceEtag,
          source_row_number: quote.row_number,
          source_match_id: quote.source_match_id,
          source_country: quote.country,
          source_competition: quote.competition,
          source_home_team: quote.home_team,
          source_away_team: quote.away_team,
          source_kickoff_utc: quote.source_match_date,
          source_record_hash: quote.raw_row["record_hash"] ?? null,
          price_time_kind: "closing_before_kickoff",
          closing_before_kickoff_verified: true,
          closing_batch_id: batchId,
          price_timestamp: null,
          imported_at: importedAt,
          odds_selection: selection.selection,
          raw_closing_triplet: {
            home: quote.odds_1,
            draw: quote.odds_x,
            away: quote.odds_2,
          },
        }),
        "1X2",
        selection.selection,
      ]);
    }
  }

  const statements = values.map(value => {
    const placeholders = "(" + columns.map(() => "?").join(",") + ")";
    return oddsDb.prepare(
      "INSERT INTO provider_odds (" + columns.join(",") + ") VALUES " + placeholders +
      " ON CONFLICT(id) DO NOTHING",
    ).bind(...value);
  });
  let insertedRows = 0;
  for (let offset = 0; offset < statements.length; offset += 40) {
    const batch = statements.slice(offset, offset + 40);
    const results = await oddsDb.batch(batch);
    if (results.length !== batch.length || results.some(result => result.success !== true)) {
      throw new Error("TIPSAUDIT_G3_PROVIDER_ODDS_INSERT_FAILED");
    }
    insertedRows += results.reduce((sum, result) =>
      sum + Math.max(0, Number(result.meta?.changes ?? 0)), 0);
  }
  return insertedRows;
}

/**
 * Daily conditional pull of the public TipsAudit CC-BY-4.0 market archive.
 * The file has 1X2 closing Pinnacle triplets and can be used only as historical
 * benchmark evidence. It never writes live odds, predictions, coupons or ledger
 * rows, and makes no OddsPapi/API-Football requests.
 */
export async function runD1ScheduledTipsAuditG3ArchiveImport(
  env: D1WorkerEnv,
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };

  try {
    const activeOwners = await db.prepare(
      "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
    ).all<{ id: string }>();
    const owners = activeOwners.results ?? [];
    if (owners.length !== 1 || !owners[0]?.id) {
      return {
        status: "skipped",
        reason: owners.length === 0 ? "NO_ACTIVE_OWNER" : "SINGLE_OWNER_SAFETY_GUARD",
        active_owners_seen: owners.length,
      };
    }
    const ownerId = owners[0].id;
    const dataset = TIPSAUDIT_G3_IMPORT_DATASET_PREFIX + ownerId;
    const priorRow = await db.prepare(
      "SELECT last_id,status,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(dataset).first<{ last_id: string | null; status: string; updated_at: string | null }>();
    const prior = parseImportState(priorRow?.last_id);
    const now = new Date();
    const nextCheck = Date.parse(String(prior.next_check_at ?? ""));
    if (prior.status === "complete" && Number.isFinite(nextCheck) && nextCheck > now.getTime()) {
      return {
        status: "current",
        reason: "TIPSAUDIT_SOURCE_CHECK_NOT_DUE",
        source_rows_matched: Number(prior.source_rows_matched ?? 0),
        unique_matches_linked: Number(prior.unique_matches_linked ?? 0),
        quotes_inserted: Number(prior.quotes_inserted ?? 0),
        updated_at: prior.updated_at ?? priorRow?.updated_at ?? null,
      };
    }

    const headers: Record<string, string> = { Accept: "text/csv", "User-Agent": "Moneyball-Global-G3/1.0" };
    if (prior.source_etag) headers["If-None-Match"] = prior.source_etag;
    const response = await fetch(TIPSAUDIT_G3_CSV_URL, {
      method: "GET",
      headers,
      redirect: "follow",
    });
    if (response.status === 304) {
      const current = {
        ...prior,
        status: "complete",
        next_check_at: new Date(now.getTime() + SOURCE_CHECK_INTERVAL_MS).toISOString(),
      };
      await saveImportState(db, ownerId, current);
      return {
        status: "current",
        reason: "TIPSAUDIT_SOURCE_UNCHANGED",
        source_rows_matched: Number(prior.source_rows_matched ?? 0),
        unique_matches_linked: Number(prior.unique_matches_linked ?? 0),
        quotes_inserted: Number(prior.quotes_inserted ?? 0),
      };
    }
    if (!response.ok) {
      return { status: "blocked", reason: "TIPSAUDIT_SOURCE_HTTP_" + response.status };
    }
    const csv = await response.text();
    const sourceFileSha256 = await sha256Hex(csv);
    const sourceEtag = response.headers.get("etag");
    if (prior.source_file_sha256 === sourceFileSha256) {
      const current = {
        ...prior,
        source_etag: sourceEtag ?? prior.source_etag ?? null,
        status: "complete",
        next_check_at: new Date(now.getTime() + SOURCE_CHECK_INTERVAL_MS).toISOString(),
      };
      await saveImportState(db, ownerId, current);
      return {
        status: "current",
        reason: "TIPSAUDIT_SOURCE_SHA256_UNCHANGED",
        source_file_sha256: sourceFileSha256,
        source_rows_matched: Number(prior.source_rows_matched ?? 0),
        unique_matches_linked: Number(prior.unique_matches_linked ?? 0),
        quotes_inserted: Number(prior.quotes_inserted ?? 0),
      };
    }

    const parsed = parseG3ArchiveOddsCsv(csv, {
      provider: TIPSAUDIT_PROVIDER,
      bookmaker: TIPSAUDIT_BOOKMAKER,
      sourceUrl: TIPSAUDIT_G3_SOURCE_URL,
      fileName: "tipsaudit-predictions-all.csv",
      timeKind: "closing_before_kickoff",
    });
    const historyQuery = buildGlobalOwnerHistoryQuery(
      ownerId,
      HISTORY_START_AT,
      now.toISOString(),
      GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
    );
    const historyResult = await db.prepare(historyQuery.sql)
      .bind(...historyQuery.bindings)
      .all<GlobalOwnerHistoryInput>();
    const sourceRows = historyResult.results ?? [];
    if (sourceRows.length >= GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT) {
      return { status: "blocked", reason: "GLOBAL_G3_OWNER_HISTORY_TRUNCATED" };
    }
    const targets = deduplicateGlobalOwnerG3Targets(
      sourceRows.filter(isEligibleGlobalOwnerHistoryRow),
    ) as GlobalHistoryTarget[];
    if (!targets.length) {
      return { status: "blocked", reason: "GLOBAL_G3_NO_ELIGIBLE_HISTORY_TARGETS" };
    }

    let unmatchedRows = 0;
    let ambiguousRows = 0;
    const acceptedRows: Array<{ target: GlobalHistoryTarget; quote: G3ArchiveCsvQuote }> = [];
    const linkedTargets = new Set<string>();
    for (const quote of parsed.quotes) {
      const match = findUniqueTipsAuditTarget(quote, targets);
      if (!match.target) {
        if (match.ambiguous) ambiguousRows += 1;
        else unmatchedRows += 1;
        continue;
      }
      acceptedRows.push({ target: match.target, quote });
      linkedTargets.add(match.target.id);
      if (linkedTargets.size > MAX_LINKED_TARGETS) {
        return { status: "blocked", reason: "TIPSAUDIT_MATCH_LIMIT_EXCEEDED" };
      }
    }

    const importedAt = new Date().toISOString();
    if (acceptedRows.length) {
      const mirrors = [...new Map(acceptedRows.map(row => [row.target.id, row.target])).values()]
        .map(target => targetAsOddsMatch(ownerId, target));
      await mirrorD1MatchesToOdds(oddsDb, mirrors, importedAt);
    }
    const quotesInserted = acceptedRows.length
      ? await writeTipsAuditClosingTriplets(
          oddsDb,
          ownerId,
          acceptedRows,
          sourceFileSha256,
          sourceEtag,
          importedAt,
        )
      : 0;
    const state: ImportState = {
      status: "complete",
      source_file_sha256: sourceFileSha256,
      source_etag: sourceEtag,
      next_check_at: new Date(Date.now() + SOURCE_CHECK_INTERVAL_MS).toISOString(),
      source_rows_parsed: parsed.quotes.length,
      source_rows_rejected: parsed.rejected_rows.length,
      source_rows_matched: acceptedRows.length,
      unique_matches_linked: linkedTargets.size,
      unmatched_rows: unmatchedRows,
      ambiguous_rows: ambiguousRows,
      quotes_inserted: quotesInserted,
      provider: TIPSAUDIT_PROVIDER,
      bookmaker: TIPSAUDIT_BOOKMAKER,
      license: "CC-BY-4.0",
    };
    await saveImportState(db, ownerId, state);
    return {
      status: "complete",
      license: "CC-BY-4.0",
      provider_requests_made: 0,
      source_file_sha256: sourceFileSha256,
      source_rows_parsed: parsed.quotes.length,
      source_rows_rejected: parsed.rejected_rows.length,
      source_rows_matched: acceptedRows.length,
      unique_matches_linked: linkedTargets.size,
      unmatched_rows: unmatchedRows,
      ambiguous_rows: ambiguousRows,
      quotes_inserted: quotesInserted,
      bookmaker: TIPSAUDIT_BOOKMAKER,
      attribution: "TipsAudit · https://tipsaudit.com",
      source_url: TIPSAUDIT_G3_SOURCE_URL,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "TIPSAUDIT_G3_ARCHIVE_IMPORT_FAILED";
    console.error("[moneyball-global-g3-tipsaudit-import]", message.slice(0, 160));
    return { status: "failed", reason: message.slice(0, 120) };
  }
}
