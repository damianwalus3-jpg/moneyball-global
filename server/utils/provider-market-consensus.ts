export interface MarketConsensusQuote {
  match_id: string;
  provider: string;
  bookmaker: string;
  odds: number | string | null;
  suspended: number | boolean | null;
  phase: string | null;
  mapped_market: string | null;
  mapped_selection: string | null;
  captured_at: string | null;
  provider_polled_at: string | null;
  price_timestamp: string | null;
}

export interface MarketConsensusPrediction {
  match_id: string;
  market: string;
  selection: string;
  probability: number | string | null;
  verdict: string;
  settlement_status: string;
  created_at?: string | null;
}

export interface MarketConsensusGroup {
  market: string;
  selection: string;
  sample: number;
  bookmakers: number;
  mean_model_probability_percent: number;
  mean_market_probability_percent: number;
  mean_edge_percentage_points: number;
  model_above_market: number;
  model_below_market: number;
}

export interface MarketOddsShadowReport {
  status: "ready" | "insufficient_quotes" | "insufficient_bookmakers";
  quote_rows_considered: number;
  complete_bookmaker_markets: number;
  predictions_reviewed: number;
  predictions_with_consensus: number;
  predictions_without_consensus: number;
  minimum_bookmakers: number;
  groups: MarketConsensusGroup[];
  note: string;
}

interface ValidQuote extends MarketConsensusQuote {
  odds_value: number;
  bookmaker_key: string;
  provider_key: string;
  captured_ms: number;
  polled_ms: number;
  price_ms: number;
}

interface BookFairProbability {
  match_id: string;
  market: string;
  selection: string;
  bookmaker_key: string;
  bookmaker: string;
  provider_key: string;
  probability: number;
  captured_ms: number;
}

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const MAX_SNAPSHOT_SPREAD_MS = 15 * 60 * 1000;
const MIN_BOOKMAKERS = 2;

function finiteOdds(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || !Number.isFinite(parsed) || parsed <= 1 ? null : parsed;
}

function freshTime(value: unknown, nowMs: number): number | null {
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) && parsed <= nowMs && nowMs - parsed <= SIX_HOURS_MS
    ? parsed
    : null;
}

function bookmakerKeyPart(value: unknown): string {
  const name = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ");
  for (const brand of ["bwin", "unibet", "ladbrokes", "circus", "betfirst"]) {
    if (new RegExp("(^|\\s)" + brand + "($|\\s)").test(name)) return brand;
  }
  return name;
}
function providerKeyPart(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function validQuote(row: MarketConsensusQuote, nowMs: number): ValidQuote | null {
  const odds = finiteOdds(row.odds);
  const bookmaker = String(row.bookmaker ?? "").trim();
  const provider = String(row.provider ?? "").trim();
  const market = String(row.mapped_market ?? "").trim().toUpperCase();
  const selection = String(row.mapped_selection ?? "").trim().toUpperCase();
  const captured = freshTime(row.captured_at, nowMs);
  const polled = freshTime(row.provider_polled_at, nowMs);
  const priced = freshTime(row.price_timestamp, nowMs);
  const isUnsuspended = row.suspended === false || Number(row.suspended) === 0;
  if (!row.match_id || !odds || !bookmaker || !provider ||
      /^(unknown|n\/a|none|null)$/i.test(bookmaker) ||
      /(tipsaudit|fair.?market|strikerapi)/i.test(provider) ||
      String(row.phase ?? "").trim().toLowerCase() !== "prematch" ||
      !isUnsuspended ||
      !["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market) ||
      !selection || captured == null || polled == null || priced == null) return null;
  return {
    ...row,
    odds_value: odds,
    bookmaker_key: bookmakerKeyPart(bookmaker),
    provider_key: providerKeyPart(provider),
    captured_ms: captured,
    polled_ms: polled,
    price_ms: priced,
  };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle] ?? null
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function marketOutcomes(market: string, rows: ValidQuote[]): string[][] {
  if (market === "1X2") return [["1", "X", "2"]];
  if (market !== "GOALS") return [];
  return [
    ["BTTS_YES", "BTTS_NO"],
    ["OVER_1.5", "UNDER_1.5"],
    ["OVER_2.5", "UNDER_2.5"],
    ["OVER_3.5", "UNDER_3.5"],
  ].filter((pair) => pair.every((selection) => rows.some((row) => row.mapped_selection?.trim().toUpperCase() === selection)));
}

/**
 * Converts complete, fresh same-bookmaker outcome sets into no-vig fair
 * probabilities. Double Chance is derived from the mutually exclusive 1X2
 * vector; it is never incorrectly de-vigged as a three-outcome market.
 */
function buildBookFairProbabilities(rows: ValidQuote[]): { fair: BookFairProbability[]; completeGroups: number } {
  const grouped = new Map<string, ValidQuote[]>();
  for (const row of rows) {
    const market = String(row.mapped_market ?? "").trim().toUpperCase();
    if (market === "DOUBLE_CHANCE") continue;
    const key = [row.match_id, row.bookmaker_key, row.provider_key, market].join("|");
    const list = grouped.get(key) ?? [];
    list.push(row);
    grouped.set(key, list);
  }

  const fair: BookFairProbability[] = [];
  let completeGroups = 0;
  const fairOneXTwoByBook = new Map<string, Record<string, number>>();

  for (const list of grouped.values()) {
    const market = String(list[0]?.mapped_market ?? "").trim().toUpperCase();
    const latestBySelection = new Map<string, ValidQuote>();
    for (const row of list) {
      const selection = String(row.mapped_selection ?? "").trim().toUpperCase();
      const current = latestBySelection.get(selection);
      if (!current || row.captured_ms > current.captured_ms) latestBySelection.set(selection, row);
    }
    const selected = [...latestBySelection.values()];
    if (selected.length < 2) continue;

    const outcomeSets = marketOutcomes(market, selected);
    for (const outcomes of outcomeSets) {
      const quoteBySelection = new Map(selected.map((row) => [
        String(row.mapped_selection ?? "").trim().toUpperCase(), row,
      ]));
      const outcomeQuotes = outcomes.map((selection) => quoteBySelection.get(selection));
      if (outcomeQuotes.some((quote) => !quote)) continue;
      const typedQuotes = outcomeQuotes.filter((quote): quote is ValidQuote => Boolean(quote));
      const newest = Math.max(...typedQuotes.map((quote) => quote.captured_ms));
      const capturedSpread = newest - Math.min(...typedQuotes.map((quote) => quote.captured_ms));
      const polledSpread = Math.max(...typedQuotes.map((quote) => quote.polled_ms)) -
        Math.min(...typedQuotes.map((quote) => quote.polled_ms));
      const priceSpread = Math.max(...typedQuotes.map((quote) => quote.price_ms)) -
        Math.min(...typedQuotes.map((quote) => quote.price_ms));
      // Synchronization is checked per mutually-exclusive outcome set. One stale
      // goal line must not invalidate a separate, freshly updated line.
      if (capturedSpread > MAX_SNAPSHOT_SPREAD_MS ||
          polledSpread > MAX_SNAPSHOT_SPREAD_MS ||
          priceSpread > MAX_SNAPSHOT_SPREAD_MS) continue;
      const inverse = typedQuotes.map((quote) => 1 / quote.odds_value);
      const overround = inverse.reduce((sum, value) => sum + value, 0);
      if (!Number.isFinite(overround) || overround <= 0) continue;
      completeGroups++;
      const exemplar = typedQuotes[0]!;
      const probabilities: Record<string, number> = {};
      outcomes.forEach((selection, index) => {
        probabilities[selection] = (inverse[index] ?? 0) / overround;
        fair.push({
          match_id: exemplar.match_id,
          market,
          selection,
          bookmaker_key: exemplar.bookmaker_key,
          bookmaker: String(exemplar.bookmaker ?? ""),
          provider_key: exemplar.provider_key,
          probability: probabilities[selection] ?? 0,
          captured_ms: newest,
        });
      });
      if (market === "1X2") {
        fairOneXTwoByBook.set([
          exemplar.match_id, exemplar.bookmaker_key, exemplar.provider_key,
        ].join("|"), probabilities);
      }
    }
  }

  // Derive non-overlapping Double Chance probabilities from each bookmaker's
  // de-vigged 1X2 outcome vector, then aggregate those bookmaker signals.
  for (const [bookKey, vector] of fairOneXTwoByBook) {
    const [matchId, bookmakerKey] = bookKey.split("|");
    if (!matchId || !bookmakerKey) continue;
    const providerKey = bookKey.split("|")[2];
    const exemplar = fair.find((row) =>
      row.match_id === matchId && row.bookmaker_key === bookmakerKey &&
      row.provider_key === providerKey && row.market === "1X2");
    if (!exemplar) continue;
    const p1 = vector["1"] ?? 0;
    const px = vector["X"] ?? 0;
    const p2 = vector["2"] ?? 0;
    for (const [selection, probability] of [
      ["1X", p1 + px],
      ["X2", px + p2],
      ["12", p1 + p2],
    ] as const) {
      fair.push({
        match_id: matchId,
        market: "DOUBLE_CHANCE",
        selection,
        bookmaker_key: bookmakerKey,
        bookmaker: exemplar.bookmaker,
        provider_key: exemplar.provider_key,
        probability,
        captured_ms: exemplar.captured_ms,
      });
    }
  }

  return { fair, completeGroups };
}


export interface MarketConsensusSnapshot {
  market: string;
  selection: string;
  probability_percent: number;
  bookmakers: number;
  /** Stable normalized names of the exact distinct books used in this median. */
  bookmaker_keys: string[];
  captured_at: string;
  snapshot_spread_ms: number;
  method: "PROPORTIONAL_NO_VIG_MEDIAN";
}

/**
 * Capture the same no-vig market probability used by the current shadow
 * report, but as a compact immutable pre-kickoff snapshot for each pick.
 * One bookmaker cannot create a consensus; complete synchronized outcome
 * vectors and fresh named-bookmaker quotes are still mandatory.
 */
export function buildMarketConsensusSnapshots(
  quotes: readonly MarketConsensusQuote[],
  nowMs = Date.now(),
): MarketConsensusSnapshot[] {
  const valid = quotes.flatMap((row) => {
    const result = validQuote(row, nowMs);
    return result ? [result] : [];
  });
  const built = buildBookFairProbabilities(valid);
  const grouped = new Map<string, BookFairProbability[]>();
  for (const row of built.fair) {
    const key = [row.match_id, row.market, row.selection].join("|");
    const rows = grouped.get(key) ?? [];
    rows.push(row);
    grouped.set(key, rows);
  }
  const snapshots: MarketConsensusSnapshot[] = [];
  for (const [key, rows] of grouped) {
    const byBookmaker = new Map<string, BookFairProbability>();
    for (const row of rows) {
      const current = byBookmaker.get(row.bookmaker_key);
      if (!current || row.captured_ms > current.captured_ms) byBookmaker.set(row.bookmaker_key, row);
    }
    if (byBookmaker.size < MIN_BOOKMAKERS) continue;
    const probability = median([...byBookmaker.values()].map((item) => item.probability));
    if (probability == null) continue;
    const [matchId, market, selection] = key.split("|");
    const capturedTimes = [...byBookmaker.values()].map((item) => item.captured_ms);
    const capturedAt = Math.max(...capturedTimes);
    const snapshotSpreadMs = capturedAt - Math.min(...capturedTimes);
    if (!matchId || !market || !selection || !Number.isFinite(capturedAt) ||
        snapshotSpreadMs > MAX_SNAPSHOT_SPREAD_MS) continue;
    snapshots.push({
      market,
      selection,
      probability_percent: Math.round(probability * 1000) / 10,
      bookmakers: byBookmaker.size,
      bookmaker_keys: [...byBookmaker.keys()].sort(),
      captured_at: new Date(capturedAt).toISOString(),
      snapshot_spread_ms: snapshotSpreadMs,
      method: "PROPORTIONAL_NO_VIG_MEDIAN",
    });
  }
  return snapshots.sort((left, right) =>
    left.market.localeCompare(right.market) || left.selection.localeCompare(right.selection)
  );
}

/**
 * Final consensus snapshots are only valid after the provider's full odds
 * pagination is committed. A partial set may be missing bookmakers/pages.
 */
export function buildMarketConsensusSnapshotsIfComplete(
  quotes: readonly MarketConsensusQuote[],
  oddsPaginationComplete: boolean,
  nowMs = Date.now(),
): MarketConsensusSnapshot[] {
  return oddsPaginationComplete ? buildMarketConsensusSnapshots(quotes, nowMs) : [];
}

/** Read-only current-market shadow report. It never writes to coupon or prediction rows. */
export function buildMarketOddsShadowReport(
  quotes: readonly MarketConsensusQuote[],
  predictions: readonly MarketConsensusPrediction[],
  nowMs = Date.now(),
): MarketOddsShadowReport {
  const valid = quotes.flatMap((row) => {
    const result = validQuote(row, nowMs);
    return result ? [result] : [];
  });
  const built = buildBookFairProbabilities(valid);

  const fairByMarketSelection = new Map<string, BookFairProbability[]>();
  for (const row of built.fair) {
    const key = [row.match_id, row.market, row.selection].join("|");
    const list = fairByMarketSelection.get(key) ?? [];
    list.push(row);
    fairByMarketSelection.set(key, list);
  }

  const latestPredictions = new Map<string, MarketConsensusPrediction>();
  for (const row of predictions) {
    const probability = Number(row.probability);
    if (!row.match_id || !row.market || !row.selection ||
        String(row.verdict).toUpperCase() !== "WYBRANY" ||
        String(row.settlement_status).toLowerCase() !== "pending" ||
        !Number.isFinite(probability) || probability <= 65 || probability > 100) continue;
    const market = String(row.market).trim().toUpperCase();
    const selection = String(row.selection).trim().toUpperCase();
    if (!["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market)) continue;
    const key = [row.match_id, market, selection].join("|");
    const current = latestPredictions.get(key);
    const currentTime = Date.parse(String(row.created_at ?? ""));
    const priorTime = Date.parse(String(current?.created_at ?? ""));
    if (!current || (Number.isFinite(currentTime) &&
        (!Number.isFinite(priorTime) || currentTime > priorTime))) latestPredictions.set(key, row);
  }

  const grouped = new Map<string, Array<{ model: number; market: number; bookmakers: number }>>();
  let withConsensus = 0;
  for (const row of latestPredictions.values()) {
    const market = String(row.market).trim().toUpperCase();
    const selection = String(row.selection).trim().toUpperCase();
    const fairRows = fairByMarketSelection.get([row.match_id, market, selection].join("|")) ?? [];
    const byBookmaker = new Map<string, BookFairProbability>();
    for (const fair of fairRows) {
      const current = byBookmaker.get(fair.bookmaker_key);
      if (!current || fair.captured_ms > current.captured_ms) byBookmaker.set(fair.bookmaker_key, fair);
    }
    const marketProbability = byBookmaker.size >= MIN_BOOKMAKERS
      ? median([...byBookmaker.values()].map((item) => item.probability))
      : null;
    if (marketProbability == null) continue;
    withConsensus++;
    const key = market + "|" + selection;
    const list = grouped.get(key) ?? [];
    list.push({
      model: Number(row.probability),
      market: marketProbability * 100,
      bookmakers: byBookmaker.size,
    });
    grouped.set(key, list);
  }

  const groups: MarketConsensusGroup[] = [...grouped.entries()].map(([key, rows]) => {
    const [market, selection] = key.split("|");
    const meanModel = rows.reduce((sum, row) => sum + row.model, 0) / rows.length;
    const meanMarket = rows.reduce((sum, row) => sum + row.market, 0) / rows.length;
    const meanEdge = rows.reduce((sum, row) => sum + row.model - row.market, 0) / rows.length;
    return {
      market: market ?? "UNKNOWN",
      selection: selection ?? "UNKNOWN",
      sample: rows.length,
      bookmakers: Math.min(...rows.map((row) => row.bookmakers)),
      mean_model_probability_percent: Math.round(meanModel * 10) / 10,
      mean_market_probability_percent: Math.round(meanMarket * 10) / 10,
      mean_edge_percentage_points: Math.round(meanEdge * 10) / 10,
      model_above_market: rows.filter((row) => row.model > row.market).length,
      model_below_market: rows.filter((row) => row.model < row.market).length,
    };
  }).sort((left, right) => right.sample - left.sample || left.market.localeCompare(right.market) ||
    left.selection.localeCompare(right.selection));

  const predictionsReviewed = latestPredictions.size;
  const withoutConsensus = predictionsReviewed - withConsensus;
  const status: MarketOddsShadowReport["status"] = valid.length === 0
    ? "insufficient_quotes"
    : withConsensus === 0 ? "insufficient_bookmakers" : "ready";
  const note = status === "ready"
    ? "Konsensus liczony jest z kompletnych, świeżych zestawów kursów co najmniej dwóch różnych bukmacherów. 1X2 i pary GOALS są normalizowane bez marży; Double Chance wynika z wektora 1X2. Raport jest shadow-only i nie zmienia kuponów."
    : status === "insufficient_quotes"
      ? "Brak świeżych, kompletnych kursów prematch do obliczenia prawdopodobieństwa rynku. Nie użyto starych kursów ani fair-odds feedów."
      : "Są świeże kursy, ale brak co najmniej dwóch bukmacherów z kompletnym zestawem wyników dla tych samych meczów. Nie wyliczono konsensusu z pojedynczej ceny.";

  return {
    status,
    quote_rows_considered: valid.length,
    complete_bookmaker_markets: built.completeGroups,
    predictions_reviewed: predictionsReviewed,
    predictions_with_consensus: withConsensus,
    predictions_without_consensus: withoutConsensus,
    minimum_bookmakers: MIN_BOOKMAKERS,
    groups,
    note,
  };
}
