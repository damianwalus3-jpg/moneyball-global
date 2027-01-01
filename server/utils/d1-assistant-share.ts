export interface AssistantShareScanRow extends Record<string, unknown> {
  id?: unknown;
  source?: unknown;
  scan_date?: unknown;
  status?: unknown;
  started_at?: unknown;
  completed_at?: unknown;
  matches_found?: unknown;
}

export type AssistantShareMatchRow = Record<string, unknown>;

export type AssistantSharePredictionRow = Record<string, unknown>;

function safeText(value: unknown, maximum = 240): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, maximum) : null;
}

function safeNumber(value: unknown): number | null {
  const number = Number(value);
  return value == null || value === "" || !Number.isFinite(number) ? null : number;
}

function safeBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function safeObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function quoteOption(value: unknown): Record<string, unknown> | null {
  const row = safeObject(value);
  if (!row) return null;
  const option: Record<string, unknown> = {
    id: safeText(row["id"], 128),
    odds: safeNumber(row["odds"]),
    provider: safeText(row["provider"], 100),
    bookmaker: safeText(row["bookmaker"], 100),
    phase: safeText(row["phase"], 32),
    suspended: row["suspended"] === true || Number(row["suspended"]) === 1,
    mapped_market: safeText(row["mapped_market"], 32),
    mapped_selection: safeText(row["mapped_selection"], 32),
    captured_at: safeText(row["captured_at"], 48),
    provider_polled_at: safeText(row["provider_polled_at"], 48),
    price_timestamp: safeText(row["price_timestamp"], 48),
  };
  if (row["record_kind"] === "BASELINE_CACHE" || row["record_kind"] === "LIVE_OBSERVATION") {
    option["record_kind"] = row["record_kind"];
  }
  if (typeof row["source_quote_id"] === "string") {
    option["source_quote_id"] = safeText(row["source_quote_id"], 128);
  }
  return option;
}

const COVERAGE_TEXT_FIELDS = [
  "decision_quote_status",
  "decision_quote_record_kind",
  "decision_quote_source_quote_id",
  "decision_quote_decided_at",
  "decision_quote_market",
  "decision_quote_selection",
  "decision_quote_id",
  "decision_quote_source",
  "decision_quote_bookmaker",
  "decision_quote_captured_at",
  "decision_quote_provider_polled_at",
  "decision_quote_price_timestamp",
  "decision_quote_phase",
  "odds_bookmaker_selection_policy",
  "odds_lock_policy",
  "odds_quote_id",
  "odds_status",
  "odds_source",
  "odds_bookmaker",
  "odds_captured_at",
  "odds_provider_polled_at",
  "odds_price_timestamp",
  "odds_phase",
  "coupon_retry_quote_status",
  "coupon_retry_quote_source",
  "coupon_retry_quote_market",
  "coupon_retry_quote_selection",
  "coupon_retry_quote_checked_at",
  "coupon_retry_quote_id",
  "coupon_retry_quote_provider",
  "coupon_retry_quote_bookmaker",
  "coupon_retry_quote_captured_at",
  "coupon_retry_quote_provider_polled_at",
  "coupon_retry_quote_price_timestamp",
  "coupon_retry_quote_phase",
] as const;

const COVERAGE_NUMBER_FIELDS = [
  "decision_quote_odds",
  "decision_quote_ev_percent",
  "coupon_retry_quote_odds",
  "home_history_matches",
  "away_history_matches",
  "model_coverage",
] as const;

const COVERAGE_BOOLEAN_FIELDS = [
  "decision_quote_suspended",
  "decision_quote_options_complete",
  "odds_locked",
  "odds_suspended",
  "coupon_retry_quote_suspended",
  "coupon_retry_quote_options_complete",
] as const;

/**
 * Build a deliberately narrow support payload for a one-time, read-only
 * ChatGPT handoff. Never spread raw D1 rows or arbitrary data_coverage keys:
 * the API key, browser/session credentials, account, coupons and bankroll
 * must never be present in this export.
 */
export function buildAssistantSharePayload(input: {
  date: string;
  generatedAt: string;
  scan: AssistantShareScanRow;
  matches: readonly AssistantShareMatchRow[];
  predictions: readonly AssistantSharePredictionRow[];
}): Record<string, unknown> {
  const matches = input.matches.slice(0, 100).map((row) => ({
    id: safeText(row["id"], 128),
    external_id: safeText(row["external_id"], 64),
    source: safeText(row["source"], 80),
    country: safeText(row["country"], 100),
    competition: safeText(row["competition"], 160),
    gender: safeText(row["gender"], 32),
    home_team: safeText(row["home_team"], 120),
    away_team: safeText(row["away_team"], 120),
    kickoff_at: safeText(row["kickoff_at"], 48),
    kickoff_date: safeText(row["kickoff_date"], 20),
    status: safeText(row["status"], 32),
  }));

  const predictions = input.predictions.slice(0, 100).map((row) => {
    const sourceCoverage = safeObject(row["data_coverage"]) ?? {};
    const coverage: Record<string, unknown> = {};
    for (const field of COVERAGE_TEXT_FIELDS) {
      const value = safeText(sourceCoverage[field], 160);
      if (value != null) coverage[field] = value;
    }
    for (const field of COVERAGE_NUMBER_FIELDS) {
      const value = safeNumber(sourceCoverage[field]);
      if (value != null) coverage[field] = value;
    }
    for (const field of COVERAGE_BOOLEAN_FIELDS) {
      const value = safeBoolean(sourceCoverage[field]);
      if (value != null) coverage[field] = value;
    }
    for (const [field, optionField] of [
      ["decision_quote_options", "decision_quote_options_complete"],
      ["coupon_retry_quote_options", "coupon_retry_quote_options_complete"],
    ] as const) {
      const rawOptions = sourceCoverage[field];
      if (Array.isArray(rawOptions)) {
        coverage[field] = rawOptions.slice(0, 10)
          .map(quoteOption)
          .filter((option): option is Record<string, unknown> => option !== null);
        if (rawOptions.length > 10) coverage[field + "_truncated"] = true;
        if (coverage[optionField] === undefined && rawOptions.length > 0) {
          coverage[optionField] = rawOptions.length <= 30;
        }
      }
    }

    return {
      id: safeText(row["id"], 128),
      match_id: safeText(row["match_id"], 128),
      model_version: safeText(row["model_version"], 100),
      market: safeText(row["market"], 32),
      selection: safeText(row["selection"], 32),
      probability: safeNumber(row["probability"]),
      confidence: safeText(row["confidence"], 32),
      verdict: safeText(row["verdict"], 32),
      rationale: safeText(row["rationale"], 600),
      created_at: safeText(row["created_at"], 48),
      odds: safeNumber(row["odds"]),
      rejection_reason: safeText(row["rejection_reason"], 160),
      decision_status: safeText(row["decision_status"], 48),
      data_coverage: coverage,
    };
  });

  const countBookmakers = (bookmakerField: string, idField: string) => {
    const counts: Record<string, number> = {};
    let withQuote = 0;
    for (const row of predictions) {
      const coverage = row.data_coverage as Record<string, unknown>;
      const bookmaker = safeText(coverage[bookmakerField], 100);
      const quoteId = coverage[idField];
      if (!bookmaker || !quoteId) continue;
      withQuote += 1;
      counts[bookmaker] = (counts[bookmaker] ?? 0) + 1;
    }
    return { counts, withQuote };
  };
  const decisionQuotes = countBookmakers("decision_quote_bookmaker", "decision_quote_id");
  const retryQuotes = countBookmakers("coupon_retry_quote_bookmaker", "coupon_retry_quote_id");
  const lockedQuotes = countBookmakers("odds_bookmaker", "odds_quote_id");

  return {
    schema: "moneyball-europa-assistant-share-v1",
    generated_at: input.generatedAt,
    date: input.date,
    scope: "EUROPA",
    privacy: {
      api_key_included: false,
      session_cookie_included: false,
      account_identity_included: false,
      coupons_included: false,
      bankroll_or_finance_included: false,
      read_only: true,
      expires_after_minutes: 15,
    },
    scan: {
      id: safeText(input.scan.id, 128),
      source: safeText(input.scan.source, 100),
      scan_date: safeText(input.scan.scan_date, 20) ?? input.date,
      status: safeText(input.scan.status, 32),
      started_at: safeText(input.scan.started_at, 48),
      completed_at: safeText(input.scan.completed_at, 48),
      matches_found: safeNumber(input.scan.matches_found),
    },
    summary: {
      fixtures_in_report: matches.length,
      predictions_in_report: predictions.length,
      predictions_with_decision_quote: decisionQuotes.withQuote,
      predictions_with_retry_quote: retryQuotes.withQuote,
      predictions_with_initial_locked_quote: lockedQuotes.withQuote,
      decision_quote_records_by_bookmaker: decisionQuotes.counts,
      retry_quote_records_by_bookmaker: retryQuotes.counts,
      initial_locked_quote_records_by_bookmaker: lockedQuotes.counts,
      truncated: input.matches.length > matches.length || input.predictions.length > predictions.length,
    },
    matches,
    predictions,
  };
}
