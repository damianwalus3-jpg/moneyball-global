export type G3ArchiveTimeKind = "timestamped" | "closing_before_kickoff";

export interface G3ArchiveCsvOptions {
  provider: string;
  bookmaker: string;
  sourceUrl: string;
  fileName: string;
  timeKind: G3ArchiveTimeKind;
  sourceCountry?: string;
  sourceCompetition?: string;
}

export interface G3ArchiveCsvQuote {
  row_number: number;
  source_match_id: string | null;
  source_match_date: string;
  source_match_day: string;
  /** Exact scheduled kickoff from the source when it includes a time and timezone. */
  source_match_kickoff_at?: string | null;
  country: string | null;
  competition: string | null;
  home_team: string;
  away_team: string;
  provider: string;
  bookmaker: string;
  price_timestamp: string | null;
  odds_1: number;
  odds_x: number;
  odds_2: number;
  raw_row: Record<string, string>;
}

export interface G3ArchiveCsvParseResult {
  quotes: G3ArchiveCsvQuote[];
  rejected_rows: Array<{ row_number: number; reason: string }>;
  delimiter: string;
}

const MAX_CSV_BYTES = 4 * 1024 * 1024;
const MAX_CSV_ROWS = 5_000;

/**
 * Only these public archive publishers explicitly define their downloaded
 * 1X2 tables as closing prices. Other manual uploads must carry real per-row
 * timestamps and use the timestamped import path.
 */
export function isApprovedG3ManualClosingSourceUrl(value: string): boolean {
  try {
    const url = new URL(String(value ?? "").trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    if (host === "footiqo.com" || host === "www.footiqo.com") {
      return path.startsWith("/database/leagues/");
    }
    if (host === "bet-done.com" || host === "www.bet-done.com") {
      return path.startsWith("/en/knowledge/databases/football/");
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeHeader(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function parseDelimitedText(input: string): { rows: string[][]; delimiter: string } {
  const csv = input.replace(/^\uFEFF/, "");
  const firstLine = csv.split(/\r?\n/, 1)[0] ?? "";
  const delimiterScores = [",", ";", "\t"].map(delimiter => {
    let count = 0;
    let quoted = false;
    for (let index = 0; index < firstLine.length; index += 1) {
      const character = firstLine[index]!;
      if (character === '"') {
        if (quoted && firstLine[index + 1] === '"') index += 1;
        else quoted = !quoted;
      } else if (character === delimiter && !quoted) count += 1;
    }
    return { delimiter, count };
  }).sort((left, right) => right.count - left.count);
  const delimiter = delimiterScores[0]?.delimiter ?? ",";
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
    } else if (character === delimiter && !quoted) {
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
  if (quoted) throw new Error("CSV_INVALID_UNCLOSED_QUOTE");
  if (cell.length || row.length) {
    row.push(cell);
    if (row.some(value => value.trim() !== "")) rows.push(row);
  }
  return { rows, delimiter };
}

function parseOdds(value: string): number | null {
  const normalized = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!normalized) return null;
  const number = Number(normalized);
  return Number.isFinite(number) && number > 1 && number <= 1000 ? number : null;
}

function parseSourceDate(value: string): { iso: string; day: string; has_time: boolean } | null {
  const raw = value.trim();
  if (!raw) return null;
  // The seller's public CSV sample writes ISO UTC as "2020-10-18 T11:35:00 Z".
  // Normalize only whitespace around the ISO separator and UTC marker.
  const normalizedRaw = raw
    .replace(/^(\d{4}-\d{2}-\d{2})\s+T\s*/i, "$1T")
    .replace(/\s+Z$/i, "Z");
  const dayFirst = normalizedRaw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = Number(dayFirst[2]);
    let year = Number(dayFirst[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    const hour = Number(dayFirst[4] ?? 0);
    const minute = Number(dayFirst[5] ?? 0);
    const second = Number(dayFirst[6] ?? 0);
    const valueDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (valueDate.getUTCFullYear() !== year || valueDate.getUTCMonth() !== month - 1 ||
        valueDate.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
    return {
      iso: valueDate.toISOString(),
      day: valueDate.toISOString().slice(0, 10),
      has_time: dayFirst[4] != null,
    };
  }

  const isoPrefix = normalizedRaw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  const parsed = Date.parse(normalizedRaw);
  if (!Number.isFinite(parsed)) return null;
  const date = new Date(parsed);
  const day = isoPrefix
    ? isoPrefix[1] + "-" + String(isoPrefix[2]).padStart(2, "0") + "-" + String(isoPrefix[3]).padStart(2, "0")
    : date.toISOString().slice(0, 10);
  return {
    iso: date.toISOString(),
    day,
    has_time: /(?:T|\s)\d{1,2}:\d{2}/.test(normalizedRaw),
  };
}

function normalizeTeam(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function splitCombinedMatch(value: string): { home: string; away: string } | null {
  const raw = value.trim();
  if (!raw) return null;
  const delimiters = [" — ", " – ", " vs. ", " vs ", " v ", " - "];
  for (const delimiter of delimiters) {
    const first = raw.indexOf(delimiter);
    if (first <= 0 || first !== raw.lastIndexOf(delimiter)) continue;
    const home = raw.slice(0, first).trim();
    const away = raw.slice(first + delimiter.length).trim();
    if (normalizeTeam(home) && normalizeTeam(away) && normalizeTeam(home) !== normalizeTeam(away)) {
      return { home, away };
    }
  }
  return null;
}

export function parseG3ArchiveOddsCsv(
  csv: string,
  options: G3ArchiveCsvOptions,
): G3ArchiveCsvParseResult {
  if (new TextEncoder().encode(csv).byteLength > MAX_CSV_BYTES) throw new Error("CSV_FILE_TOO_LARGE");
  if (!options.provider.trim() || !options.bookmaker.trim() || !options.sourceUrl.trim()) {
    throw new Error("CSV_SOURCE_METADATA_REQUIRED");
  }
  if (!/^https:\/\//i.test(options.sourceUrl.trim())) throw new Error("CSV_SOURCE_URL_INVALID");
  if (options.timeKind !== "timestamped" && options.timeKind !== "closing_before_kickoff") {
    throw new Error("CSV_TIME_KIND_INVALID");
  }

  const parsed = parseDelimitedText(csv);
  if (parsed.rows.length < 2) throw new Error("CSV_HEADER_OR_ROWS_MISSING");
  if (parsed.rows.length - 1 > MAX_CSV_ROWS) throw new Error("CSV_TOO_MANY_ROWS");
  const headers = parsed.rows[0]!.map(normalizeHeader);
  const duplicates = headers.filter((header, index) => header && headers.indexOf(header) !== index);
  if (duplicates.length) throw new Error("CSV_DUPLICATE_HEADERS");
  const headerIndex = new Map(headers.map((header, index) => [header, index]));
  const aliases = {
    date: ["matchdate", "match_date", "date", "datetime", "kickoff", "kickoff_at", "kickoff_utc", "kickoffutc", "fixture_date", "start_time", "commence_time"],
    home: ["hometeam", "home_team", "home", "team1", "participant1", "home_name"],
    away: ["awayteam", "away_team", "away", "team2", "participant2", "away_name"],
    match: ["match", "fixture", "event", "match_name", "fixture_name"],
    country: ["country", "region", "nation"],
    competition: ["league", "competition", "tournament", "division", "comp"],
    // Prefer explicitly named closing columns when a source exports both open and close.
    homeOdds: ["close_1", "closing_1", "1_close", "1_closing", "close_home", "closing_home", "home_odds_close", "home_odds_closing", "h_close", "hc", "h", "homewin", "home_win", "odds1", "odds_1", "home_odds", "1", "1x2_1", "ft_1"],
    drawOdds: ["close_x", "closing_x", "x_close", "x_closing", "close_draw", "closing_draw", "draw_odds_close", "draw_odds_closing", "d_close", "dc", "d", "draw", "draw_odds", "oddsx", "odds_x", "x", "1x2_x", "ft_x"],
    awayOdds: ["close_2", "closing_2", "2_close", "2_closing", "close_away", "closing_away", "away_odds_close", "away_odds_closing", "a_close", "ac", "a", "awaywin", "away_win", "odds2", "odds_2", "away_odds", "2", "1x2_2", "ft_2"],
    timestamp: ["snapshotat", "snapshot_at", "price_timestamp", "quote_time_utc", "quote_timestamp", "timestamp", "odds_timestamp", "captured_at", "updated_at"],
    provider: ["provider", "source", "data_source", "archive"],
    bookmaker: ["bookmaker", "bookmaker_name", "operator"],
    matchId: ["id", "match_id", "fixture_id", "event_id"],
  } as const;
  const findColumn = (names: readonly string[]) => names.find(name => headerIndex.has(name)) ?? null;
  const columns = Object.fromEntries(Object.entries(aliases).map(([key, names]) => [key, findColumn(names)])) as Record<keyof typeof aliases, string | null>;

  // Olivier Sports Data's Asia/Africa / All-in-One files keep one match per
  // row and expose a separate timestamped closing FT 1X2 triplet per book.
  // Select exactly the requested bookmaker; never mix prices across books.
  const olivierBookPrefixes: Record<string, string> = {
    bet365: "bet365",
    bet365_sportsbook: "bet365",
    pinnacle: "pinnacle",
    unibet: "unibet",
    betfair: "betfair",
    betfair_sportsbook: "betfair",
    betsson: "betsson",
  };
  const olivierPrefix = olivierBookPrefixes[normalizeHeader(options.bookmaker)];
  if (olivierPrefix) {
    const home = olivierPrefix + "_ft_1x2_close_home";
    const draw = olivierPrefix + "_ft_1x2_close_draw";
    const away = olivierPrefix + "_ft_1x2_close_away";
    const time = olivierPrefix + "_ft_1x2_close_time";
    if (headerIndex.has(home) && headerIndex.has(draw) && headerIndex.has(away) && headerIndex.has(time)) {
      columns.homeOdds = home;
      columns.drawOdds = draw;
      columns.awayOdds = away;
      columns.timestamp = time;
    }
  }
  // Football-Data-style CSVs expose separate bookmaker columns such as
  // B365H/B365D/B365A, PSCH/PSCD/PSCA and AvgCH/AvgCD/AvgCA.
  // Select only the requested bookmaker's triplet rather than mixing prices.
  if (!columns.homeOdds || !columns.drawOdds || !columns.awayOdds) {
    const requestedBookmaker = normalizeHeader(options.bookmaker);
    const timestampedPrefixes: Record<string, string[]> = {
      bet365: ["b365"],
      pinnacle: ["ps", "pin"],
      william_hill: ["wh"],
      betfair: ["bf", "bfe"],
      betway: ["bw"],
      ladbrokes: ["lb"],
      unibet: ["ub"],
      betvictor: ["vc", "bv"],
      average: ["avg"],
      avg: ["avg"],
    };
    const closingPrefixes: Record<string, string[]> = {
      bet365: ["b365c"],
      pinnacle: ["psc"],
      william_hill: ["whc"],
      betfair: ["bfc", "bfec"],
      betway: ["bwc"],
      ladbrokes: ["lbc"],
      unibet: ["ubc"],
      betvictor: ["vcc", "bvc"],
      average_closing: ["avgc"],
      closing_average: ["avgc"],
      average: ["avgc"],
      avg: ["avgc"],
      maximum_closing: ["maxc"],
      max_closing: ["maxc"],
    };
    // Never label opening/current prices as closing prices. When the source
    // provides closing columns, the closing mode only accepts those explicit
    // columns; timestamped imports may select their corresponding live fields.
    const prefixes = options.timeKind === "closing_before_kickoff"
      ? closingPrefixes
      : timestampedPrefixes;
    const prefix = prefixes[requestedBookmaker]?.find(candidate =>
      headerIndex.has(candidate + "h") && headerIndex.has(candidate + "d") && headerIndex.has(candidate + "a")
    );
    if (prefix) {
      columns.homeOdds = prefix + "h";
      columns.drawOdds = prefix + "d";
      columns.awayOdds = prefix + "a";
    }
  }
  const required = ["date", "homeOdds", "drawOdds", "awayOdds"] as const;
  const missing: string[] = required.filter(key => !columns[key]);
  const hasSeparateTeams = Boolean(columns.home && columns.away);
  const hasCombinedMatch = Boolean(columns.match);
  if (!hasSeparateTeams && !hasCombinedMatch) missing.push("home/away-or-match");
  if (missing.length) throw new Error("CSV_REQUIRED_COLUMNS_MISSING:" + missing.join(","));

  const quotes: G3ArchiveCsvQuote[] = [];
  const rejectedRows: Array<{ row_number: number; reason: string }> = [];
  for (let rowIndex = 1; rowIndex < parsed.rows.length; rowIndex += 1) {
    const values = parsed.rows[rowIndex]!;
    const record = Object.fromEntries(headers.map((header, index) => [header, String(values[index] ?? "").trim()]));
    const get = (column: string | null) => column ? record[column] ?? "" : "";
    const sourceDate = parseSourceDate(get(columns.date));
    const splitMatch = !columns.home || !columns.away
      ? splitCombinedMatch(get(columns.match))
      : null;
    const home = get(columns.home) || splitMatch?.home || "";
    const away = get(columns.away) || splitMatch?.away || "";
    const odds1 = parseOdds(get(columns.homeOdds));
    const oddsX = parseOdds(get(columns.drawOdds));
    const odds2 = parseOdds(get(columns.awayOdds));
    const rowNumber = rowIndex + 1;
    if (!sourceDate || !normalizeTeam(home) || !normalizeTeam(away) || normalizeTeam(home) === normalizeTeam(away)) {
      rejectedRows.push({ row_number: rowNumber, reason: "MATCH_DATE_OR_TEAM_INVALID" });
      continue;
    }
    if (odds1 == null || oddsX == null || odds2 == null) {
      rejectedRows.push({ row_number: rowNumber, reason: "INCOMPLETE_OR_INVALID_1X2" });
      continue;
    }
    const rowTimestampRaw = get(columns.timestamp);
    const priceTimestamp = options.timeKind === "timestamped" ? parseSourceDate(rowTimestampRaw) : null;
    if (options.timeKind === "timestamped" && !priceTimestamp) {
      rejectedRows.push({ row_number: rowNumber, reason: "PRICE_TIMESTAMP_MISSING_OR_INVALID" });
      continue;
    }
    const rowProvider = get(columns.provider) || options.provider.trim();
    const rowBookmaker = get(columns.bookmaker) || options.bookmaker.trim();
    if (!rowProvider || !rowBookmaker) {
      rejectedRows.push({ row_number: rowNumber, reason: "PROVIDER_OR_BOOKMAKER_MISSING" });
      continue;
    }
    const rawRow = Object.fromEntries(headers.map((header, index) => [header, String(values[index] ?? "").trim()]));
    quotes.push({
      row_number: rowNumber,
      source_match_id: get(columns.matchId) || null,
      source_match_date: get(columns.date),
      source_match_day: sourceDate.day,
      source_match_kickoff_at: sourceDate.has_time ? sourceDate.iso : null,
      country: get(columns.country) || options.sourceCountry?.trim() || null,
      competition: get(columns.competition) || options.sourceCompetition?.trim() || null,
      home_team: home,
      away_team: away,
      provider: rowProvider,
      bookmaker: rowBookmaker,
      price_timestamp: priceTimestamp?.iso ?? null,
      odds_1: odds1,
      odds_x: oddsX,
      odds_2: odds2,
      raw_row: rawRow,
    });
  }
  return { quotes, rejected_rows: rejectedRows, delimiter: parsed.delimiter };
}

/**
 * Exact source kickoff is stronger than a date-only value. When a source
 * provides it, require a close match to the owner target; a date-only source
 * continues through the separately bounded day-level fallback.
 */
export function isG3ArchiveKickoffWithinTolerance(
  sourceKickoffAt: string,
  targetKickoffAt: string,
  toleranceHours = 4,
): boolean {
  const source = Date.parse(String(sourceKickoffAt ?? ""));
  const target = Date.parse(String(targetKickoffAt ?? ""));
  if (!Number.isFinite(source) || !Number.isFinite(target) ||
      !Number.isFinite(toleranceHours) || toleranceHours < 0 || toleranceHours > 24) {
    return false;
  }
  return Math.abs(source - target) <= toleranceHours * 60 * 60 * 1000;
}

export function normalizeG3ArchiveMatchName(value: unknown): string {
  return normalizeTeam(String(value ?? ""));
}

export function normalizeG3ArchiveScope(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
