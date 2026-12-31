export type VigarchiveBookmaker = "Pinnacle" | "Bet365" | "SBOBET" | "Singbet";

export interface VigarchiveMatch {
  match_id: string;
  competition_id: string;
  competition: string;
  country: string;
  season: string;
  round: string;
  kickoff_utc: string;
  home_team: string;
  away_team: string;
  kickoff_ms: number;
}

export interface VigarchiveQuote {
  match_id: string;
  bookmaker: VigarchiveBookmaker;
  sequence: number;
  quote_time_utc: string;
  quote_time_ms: number;
  home_odds: number;
  draw_odds: number;
  away_odds: number;
}

export interface VigarchiveImportBatch {
  file_name: string;
  csv: string;
  rows: number;
}

export interface VigarchiveImportSummary {
  bookmaker: VigarchiveBookmaker;
  matches_file_rows: number;
  target_competition_matches: number;
  odds_rows_scanned: number;
  selected_bookmaker_rows: number;
  pre_kickoff_updates: number;
  post_kickoff_updates_skipped: number;
  invalid_rows_skipped: number;
  rows_without_match_metadata: number;
  unique_last_pre_kickoff_quotes: number;
  unique_quotes_by_competition: Record<string, number>;
}

export interface VigarchiveImportPreparation {
  batches: VigarchiveImportBatch[];
  summary: VigarchiveImportSummary;
}

export interface VigarchiveQuoteSelection {
  latest: Map<string, VigarchiveQuote>;
  odds_rows_scanned: number;
  selected_bookmaker_rows: number;
  pre_kickoff_updates: number;
  post_kickoff_updates_skipped: number;
  invalid_rows_skipped: number;
  rows_without_match_metadata: number;
}

const DEFAULT_MAX_ROWS_PER_BATCH = 4_500;
const MAX_MATCH_ROWS = 100_000;
const MAX_ODDS_ROWS_PER_CHUNK = 250_000;
const MIN_IMPORT_DATE = "2024-01-01T00:00:00.000Z";
const MAX_IMPORT_DATE = "2026-11-30T23:59:59.999Z";

function normalize(value: string): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function parseCsv(input: string): string[][] {
  const csv = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index]!;
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && csv[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some(value => value.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error("VIGARCHIVE_CSV_UNCLOSED_QUOTE");
  if (cell.length || row.length) {
    row.push(cell);
    if (row.some(value => value.trim() !== "")) rows.push(row);
  }
  return rows;
}

function indexHeaders(headers: string[]): Map<string, number> {
  const result = new Map<string, number>();
  headers.forEach((value, index) => {
    const key = normalize(value).replace(/ /g, "_");
    if (result.has(key)) throw new Error("VIGARCHIVE_DUPLICATE_HEADER:" + key);
    result.set(key, index);
  });
  return result;
}

function requiredColumn(index: Map<string, number>, name: string): number {
  const value = index.get(name);
  if (value == null) throw new Error("VIGARCHIVE_REQUIRED_COLUMN_MISSING:" + name);
  return value;
}

function isTargetCompetition(match: VigarchiveMatch): "Botola Pro" | "Ligue 1" | null {
  const country = normalize(match.country);
  const competition = normalize(match.competition);
  if (country === "morocco" && competition.startsWith("botola pro") && !competition.includes("2")) {
    return "Botola Pro";
  }
  if (country === "algeria" &&
      competition.includes("ligue professionnelle 1") &&
      !competition.includes("2")) {
    return "Ligue 1";
  }
  return null;
}

function parseOdds(value: string): number | null {
  const number = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(number) && number > 1 && number <= 1_000 ? number : null;
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function parseVigarchiveMatchesCsv(csv: string): Map<string, VigarchiveMatch> {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new Error("VIGARCHIVE_MATCHES_ROWS_MISSING");
  if (rows.length - 1 > MAX_MATCH_ROWS) throw new Error("VIGARCHIVE_MATCHES_TOO_MANY_ROWS");
  const index = indexHeaders(rows[0]!);
  const columns = {
    match_id: requiredColumn(index, "match_id"),
    competition_id: requiredColumn(index, "competition_id"),
    competition: requiredColumn(index, "competition"),
    country: requiredColumn(index, "country"),
    season: requiredColumn(index, "season"),
    round: index.get("round"),
    kickoff_utc: requiredColumn(index, "kickoff_utc"),
    home_team: requiredColumn(index, "home_team"),
    away_team: requiredColumn(index, "away_team"),
  };
  const matches = new Map<string, VigarchiveMatch>();
  for (const row of rows.slice(1)) {
    const matchId = String(row[columns.match_id] ?? "").trim();
    const kickoffUtc = String(row[columns.kickoff_utc] ?? "").trim();
    const kickoffMs = Date.parse(kickoffUtc);
    const homeTeam = String(row[columns.home_team] ?? "").trim();
    const awayTeam = String(row[columns.away_team] ?? "").trim();
    if (!matchId || !Number.isFinite(kickoffMs) || !homeTeam || !awayTeam) continue;
    const match: VigarchiveMatch = {
      match_id: matchId,
      competition_id: String(row[columns.competition_id] ?? "").trim(),
      competition: String(row[columns.competition] ?? "").trim(),
      country: String(row[columns.country] ?? "").trim(),
      season: String(row[columns.season] ?? "").trim(),
      round: columns.round == null ? "" : String(row[columns.round] ?? "").trim(),
      kickoff_utc: new Date(kickoffMs).toISOString(),
      home_team: homeTeam,
      away_team: awayTeam,
      kickoff_ms: kickoffMs,
    };
    const previous = matches.get(matchId);
    if (previous && (
      previous.kickoff_ms !== match.kickoff_ms ||
      previous.competition_id !== match.competition_id ||
      normalize(previous.country) !== normalize(match.country) ||
      normalize(previous.competition) !== normalize(match.competition) ||
      normalize(previous.season) !== normalize(match.season) ||
      normalize(previous.home_team) !== normalize(match.home_team) ||
      normalize(previous.away_team) !== normalize(match.away_team)
    )) {
      throw new Error("VIGARCHIVE_CONFLICTING_MATCH_ID:" + matchId);
    }
    matches.set(matchId, match);
  }
  return matches;
}

export function selectLatestVigarchivePreKickoffQuotes(
  matches: Map<string, VigarchiveMatch>,
  oddsChunks: Array<{ fileName: string; csv: string }>,
  bookmaker: VigarchiveBookmaker,
): VigarchiveQuoteSelection {
  const latest = new Map<string, VigarchiveQuote>();
  let oddsRowsScanned = 0;
  let selectedBookmakerRows = 0;
  let preKickoffUpdates = 0;
  let postKickoffUpdatesSkipped = 0;
  let invalidRowsSkipped = 0;
  let rowsWithoutMatchMetadata = 0;

  for (const chunk of oddsChunks) {
    const rows = parseCsv(chunk.csv);
    if (rows.length < 2) throw new Error("VIGARCHIVE_ODDS_ROWS_MISSING:" + chunk.fileName);
    if (rows.length - 1 > MAX_ODDS_ROWS_PER_CHUNK) throw new Error("VIGARCHIVE_ODDS_TOO_MANY_ROWS:" + chunk.fileName);
    const index = indexHeaders(rows[0]!);
    const columns = {
      match_id: requiredColumn(index, "match_id"),
      bookmaker: requiredColumn(index, "bookmaker"),
      sequence: requiredColumn(index, "sequence"),
      quote_time_utc: requiredColumn(index, "quote_time_utc"),
      home_odds: requiredColumn(index, "home_odds"),
      draw_odds: requiredColumn(index, "draw_odds"),
      away_odds: requiredColumn(index, "away_odds"),
    };
    for (const row of rows.slice(1)) {
      oddsRowsScanned += 1;
      const matchId = String(row[columns.match_id] ?? "").trim();
      const rowBookmaker = String(row[columns.bookmaker] ?? "").trim();
      if (rowBookmaker.toLowerCase() !== bookmaker.toLowerCase()) continue;
      selectedBookmakerRows += 1;
      const match = matches.get(matchId);
      if (!match) {
        rowsWithoutMatchMetadata += 1;
        continue;
      }
      const sequence = Number(row[columns.sequence]);
      const quoteTimeRaw = String(row[columns.quote_time_utc] ?? "").trim();
      const quoteTimeMs = Date.parse(quoteTimeRaw);
      const homeOdds = parseOdds(row[columns.home_odds] ?? "");
      const drawOdds = parseOdds(row[columns.draw_odds] ?? "");
      const awayOdds = parseOdds(row[columns.away_odds] ?? "");
      if (!Number.isInteger(sequence) || sequence < 0 || !Number.isFinite(quoteTimeMs) ||
          homeOdds == null || drawOdds == null || awayOdds == null) {
        invalidRowsSkipped += 1;
        continue;
      }
      if (quoteTimeMs >= match.kickoff_ms) {
        postKickoffUpdatesSkipped += 1;
        continue;
      }
      preKickoffUpdates += 1;
      const quote: VigarchiveQuote = {
        match_id: matchId,
        bookmaker,
        sequence,
        quote_time_utc: new Date(quoteTimeMs).toISOString(),
        quote_time_ms: quoteTimeMs,
        home_odds: homeOdds,
        draw_odds: drawOdds,
        away_odds: awayOdds,
      };
      const previous = latest.get(matchId);
      if (!previous || quote.quote_time_ms > previous.quote_time_ms ||
          (quote.quote_time_ms === previous.quote_time_ms && quote.sequence > previous.sequence)) {
        latest.set(matchId, quote);
      }
    }
  }

  return {
    latest,
    odds_rows_scanned: oddsRowsScanned,
    selected_bookmaker_rows: selectedBookmakerRows,
    pre_kickoff_updates: preKickoffUpdates,
    post_kickoff_updates_skipped: postKickoffUpdatesSkipped,
    invalid_rows_skipped: invalidRowsSkipped,
    rows_without_match_metadata: rowsWithoutMatchMetadata,
  };
}

export function readVigarchiveCsvFile(file: File): Promise<string> {
  if (!file.name.toLowerCase().endsWith(".gz")) return file.text();
  if (typeof DecompressionStream === "undefined") {
    throw new Error("VIGARCHIVE_GZIP_NOT_SUPPORTED_USE_CSV");
  }
  return file.arrayBuffer().then(async buffer => {
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  });
}

export function prepareVigarchiveG3Import(
  matchesCsv: string,
  oddsChunks: Array<{ fileName: string; csv: string }>,
  bookmaker: VigarchiveBookmaker,
  maxRowsPerBatch = DEFAULT_MAX_ROWS_PER_BATCH,
): VigarchiveImportPreparation {
  if (!["Pinnacle", "Bet365", "SBOBET", "Singbet"].includes(bookmaker)) {
    throw new Error("VIGARCHIVE_BOOKMAKER_INVALID");
  }
  if (!Number.isInteger(maxRowsPerBatch) || maxRowsPerBatch < 1 || maxRowsPerBatch > 5_000) {
    throw new Error("VIGARCHIVE_BATCH_LIMIT_INVALID");
  }
  if (!oddsChunks.length || oddsChunks.length > 50) throw new Error("VIGARCHIVE_ODDS_FILES_LIMIT");

  const allMatches = parseVigarchiveMatchesCsv(matchesCsv);
  const scopedMatches = new Map<string, { match: VigarchiveMatch; competition: "Botola Pro" | "Ligue 1" }>();
  for (const [id, match] of allMatches) {
    const competition = isTargetCompetition(match);
    const kickoffMs = match.kickoff_ms;
    if (!competition || kickoffMs < Date.parse(MIN_IMPORT_DATE) || kickoffMs > Date.parse(MAX_IMPORT_DATE)) continue;
    scopedMatches.set(id, { match, competition });
  }
  const selection = selectLatestVigarchivePreKickoffQuotes(
    new Map([...scopedMatches.entries()].map(([id, value]) => [id, value.match])),
    oddsChunks,
    bookmaker,
  );
  const selected = [...selection.latest.values()].sort((left, right) => {
    const leftMatch = scopedMatches.get(left.match_id)!.match;
    const rightMatch = scopedMatches.get(right.match_id)!.match;
    return leftMatch.kickoff_ms - rightMatch.kickoff_ms || left.match_id.localeCompare(right.match_id);
  });
  const uniqueQuotesByCompetition: Record<string, number> = { "Botola Pro": 0, "Ligue 1": 0 };
  for (const quote of selected) {
    const competition = scopedMatches.get(quote.match_id)!.competition;
    uniqueQuotesByCompetition[competition] = (uniqueQuotesByCompetition[competition] ?? 0) + 1;
  }

  const header = [
    "Match_ID", "Country", "Competition", "Kickoff_UTC", "Home_Team", "Away_Team",
    "Bookmaker", "Quote_Time_UTC", "Home_Odds", "Draw_Odds", "Away_Odds", "Sequence",
    "Source_Competition", "Source_Season", "Source_Round",
  ];
  const batches: VigarchiveImportBatch[] = [];
  for (let offset = 0; offset < selected.length; offset += maxRowsPerBatch) {
    const quotes = selected.slice(offset, offset + maxRowsPerBatch);
    const lines = [header.join(",")];
    for (const quote of quotes) {
      const match = scopedMatches.get(quote.match_id)!.match;
      lines.push([
        match.match_id, match.country, scopedMatches.get(quote.match_id)!.competition,
        match.kickoff_utc, match.home_team, match.away_team, quote.bookmaker, quote.quote_time_utc,
        quote.home_odds, quote.draw_odds, quote.away_odds, quote.sequence,
        match.competition, match.season, match.round,
      ].map(csvCell).join(","));
    }
    batches.push({
      file_name: "vigarchive-" + bookmaker.toLowerCase() + "-last-prematch-" +
        String(batches.length + 1).padStart(2, "0") + ".csv",
      csv: lines.join("\n"),
      rows: quotes.length,
    });
  }

  return {
    batches,
    summary: {
      bookmaker,
      matches_file_rows: allMatches.size,
      target_competition_matches: scopedMatches.size,
      odds_rows_scanned: selection.odds_rows_scanned,
      selected_bookmaker_rows: selection.selected_bookmaker_rows,
      pre_kickoff_updates: selection.pre_kickoff_updates,
      post_kickoff_updates_skipped: selection.post_kickoff_updates_skipped,
      invalid_rows_skipped: selection.invalid_rows_skipped,
      rows_without_match_metadata: selection.rows_without_match_metadata,
      unique_last_pre_kickoff_quotes: selected.length,
      unique_quotes_by_competition: uniqueQuotesByCompetition,
    },
  };
}
