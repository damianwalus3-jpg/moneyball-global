import { describe, expect, it } from "vitest";
import {
  buildD1CouponReconciliationReadinessQuery,
  buildD1PendingCouponLegSelectionDiagnosticsQuery,
  buildD1PendingCouponLegMatchDiagnosticsQuery,
  buildD1PendingCouponHighlightlyDiagnosticsQuery,
  buildD1CouponLegLookupQueries,
  buildD1MatchesByPendingIdsQuery,
  buildD1PendingCouponMatchJoin,
  chunkD1PendingResultMatchIds,
  buildD1ReusableStoredResultsQueries,
  chunkD1ReusableStoredResultsQueries,
  D1_STORED_RESULT_READ_BATCH_STATEMENTS,
  buildD1OldestPendingCouponMatchesQuery,
  buildD1PendingPredictionMatchIdsQueries,
  buildD1ReadyCouponReconciliationQuery,
  isReusableD1VerifiedResult,
  isD1TheSportsDbRateLimitError,
  shouldRequestD1TheSportsDb,
  selectFairD1ResultDates,
  prioritizeD1CouponLinkedMatches,
  selectIndependentResultForMatch,
  selectD1FreshHighlightlyObservation,
  confirmD1StoredHighlightlyWithAlternates,
  confirmD1IndependentAlternatePair,
  buildD1ResultScopePlan,
  createD1ResultSyncStageError,
} from "./d1-automatic-results-sync";
import { confirmPublicResult, type PublicScoreFixture } from "./d1-results-public-feeds";

describe("D1 result-sync failure stage diagnostics", () => {
  it("preserves the failing stage and bounded error detail", () => {
    const error = createD1ResultSyncStageError("GLOBAL_PENDING_MATCH_IDS", new Error("D1 DB is overloaded"));
    expect(error.message).toBe("D1_RESULT_SYNC_STAGE:GLOBAL_PENDING_MATCH_IDS; D1 DB is overloaded");
  });

  it("bounds unknown provider/runtime error detail", () => {
    const error = createD1ResultSyncStageError("DUE_MATCH_COUNT", "x".repeat(500));
    expect(error.message.startsWith("D1_RESULT_SYNC_STAGE:DUE_MATCH_COUNT; UNKNOWN_D1_RESULT_SYNC_ERROR")).toBe(true);
    expect(error.message.length).toBeLessThan(150);
  });
});

describe("indexed pending prediction settlement queues", () => {
  it("keeps pending match queue SQL index-compatible for EUROPA and GLOBAL scopes", () => {
    const all = buildD1PendingPredictionMatchIdsQueries("europe");
    const global = buildD1PendingPredictionMatchIdsQueries("global");
    expect(all.countSql).toContain("FROM predictions");
    expect(all.pageSql).toContain("FROM predictions");
    expect(all.countSql).toContain("match_id IS NOT NULL");
    expect(all.countSql).toContain("NOT (json_valid(data_coverage) = 1");
    expect(global.countSql).toContain("FROM predictions");
    expect(global.pageSql).toContain("FROM predictions");
    expect(global.countSql).toContain("json_valid(data_coverage) = 1");
    expect(global.countSql).not.toContain("NOT (json_valid(data_coverage) = 1");
  });
});

describe("EUROPA/GLOBAL result scope planning", () => {
  const europe = {
    id: "europe-match", owner_id: "owner-1", external_id: "1", source: "API-Football",
    home_team: "Club Brugge", away_team: "KAA Gent", kickoff_at: "2026-12-23T19:00:00.000Z",
    status: "scheduled", country: "Belgium", competition: "Jupiler Pro League", gender: "men",
  };
  const global = {
    id: "global-match", owner_id: "owner-1", external_id: "2", source: "API-Football",
    home_team: "Inter Miami", away_team: "LA Galaxy", kickoff_at: "2026-12-23T20:00:00.000Z",
    status: "scheduled", country: "United States", competition: "Major League Soccer", gender: "men",
  };
  const shared = {
    id: "shared-match", owner_id: "owner-1", external_id: "3", source: "API-Football",
    home_team: "Real Madrid", away_team: "Manchester City", kickoff_at: "2026-12-23T21:00:00.000Z",
    status: "scheduled", country: "World", competition: "UEFA Champions League", gender: "men",
  };
  const unknownGlobal = {
    id: "unknown-global", owner_id: "owner-1", external_id: "4", source: "API-Football",
    home_team: "Some FC", away_team: "Other FC", kickoff_at: "2026-12-23T22:00:00.000Z",
    status: "scheduled", country: "Atlantis", competition: "Premier League", gender: "men",
  };

  it("keeps a UEFA fixture in EUROPA and out of non-European GLOBAL", () => {
    const plan = buildD1ResultScopePlan(
      [europe, global, shared, unknownGlobal],
      new Set(["global-match", "shared-match", "unknown-global"]),
      new Set(["europe-match", "shared-match"]),
    );
    expect(plan.due.map(match => match.id).sort()).toEqual(["europe-match", "global-match", "shared-match"]);
    expect(plan.scopeByMatchId.get("europe-match")).toBe("europe");
    expect(plan.scopeByMatchId.get("global-match")).toBe("global");
    expect(plan.scopeByMatchId.get("shared-match")).toBe("europe");
    expect(plan.scopeByMatchId.has("unknown-global")).toBe(false);
    expect(plan.globalDueMatches).toBe(1);
    expect(plan.globalOutOfScopeMatches).toBe(2);
  });

  it("never routes a Global-only fixture through the Europe scope even if it is in the general due-match batch", () => {
    const plan = buildD1ResultScopePlan(
      [global],
      new Set(["global-match"]),
      new Set(),
    );
    expect(plan.due).toEqual([global]);
    expect(plan.scopeByMatchId.get("global-match")).toBe("global");
  });
});

describe("coupon-linked result lookup priority", () => {
  it("checks active coupon fixtures before general background fixtures", () => {
    const matches = [
      { id: "background-2", kickoff_at: "2026-12-20T10:00:00.000Z" },
      { id: "coupon-2", kickoff_at: "2026-12-20T12:00:00.000Z" },
      { id: "background-1", kickoff_at: "2026-12-20T09:00:00.000Z" },
      { id: "coupon-1", kickoff_at: "2026-12-20T11:00:00.000Z" },
    ];
    expect(prioritizeD1CouponLinkedMatches(matches, ["coupon-1", "coupon-2"]).map((match) => match.id))
      .toEqual(["coupon-1", "coupon-2", "background-1", "background-2"]);
  });

  it("keeps background ordering deterministic when no coupon matches are prioritized", () => {
    const matches = [
      { id: "b", kickoff_at: "2026-12-20T10:00:00.000Z" },
      { id: "a", kickoff_at: "2026-12-20T10:00:00.000Z" },
    ];
    expect(prioritizeD1CouponLinkedMatches(matches, []).map((match) => match.id)).toEqual(["a", "b"]);
  });
});

describe("TheSportsDB rate-limit circuit", () => {
  it("recognizes provider HTTP 429 and rate-limit errors", () => {
    expect(isD1TheSportsDbRateLimitError(new Error("TheSportsDB HTTP 429"))).toBe(true);
    expect(isD1TheSportsDbRateLimitError(new Error("rate limit exceeded"))).toBe(true);
    expect(isD1TheSportsDbRateLimitError(new Error("HTTP 503 unavailable"))).toBe(false);
    expect(isD1TheSportsDbRateLimitError(new Error("network timeout"))).toBe(false);
  });

  it("stops requests after the first 429 but keeps the remaining budget otherwise", () => {
    expect(shouldRequestD1TheSportsDb(8, false)).toBe(true);
    expect(shouldRequestD1TheSportsDb(1, false)).toBe(true);
    expect(shouldRequestD1TheSportsDb(0, false)).toBe(false);
    expect(shouldRequestD1TheSportsDb(8, true)).toBe(false);
  });
});

describe("D1 pending result ID batching", () => {
  it("keeps every bound-ID query at or below 40 unique IDs", () => {
    const ids = Array.from({ length: 545 }, (_, index) => "match-" + index);
    const chunks = chunkD1PendingResultMatchIds(ids);
    expect(chunks.map((chunk) => chunk.length)).toEqual([
      ...Array(13).fill(40),
      25,
    ]);
    expect(chunks.flat()).toEqual(ids);
    expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThanOrEqual(40);
  });

  it("deduplicates IDs and removes blank values before chunking", () => {
    expect(chunkD1PendingResultMatchIds([" a ", "b", "a", "", "  ", "c"], 2))
      .toEqual([["a", "b"], ["c"]]);
  });

  it("uses a safe batch size when the requested size is invalid or too large", () => {
    const ids = Array.from({ length: 83 }, (_, index) => String(index));
    expect(chunkD1PendingResultMatchIds(ids, 500).map((chunk) => chunk.length))
      .toEqual([40, 40, 3]);
    expect(chunkD1PendingResultMatchIds(ids, 0).every((chunk) => chunk.length === 1)).toBe(true);
  });
});


describe("D1 stored dual-source result read batching", () => {
  it("uses bounded batches to reduce separate D1 requests without reordering queries", () => {
    const queries = Array.from({ length: 53 }, (_, index) => ({
      sql: "SELECT " + index,
      bindings: ["owner-" + index],
    }));
    const batches = chunkD1ReusableStoredResultsQueries(queries);
    expect(D1_STORED_RESULT_READ_BATCH_STATEMENTS).toBe(20);
    expect(batches.map(batch => batch.length)).toEqual([20, 20, 13]);
    expect(batches.flat()).toEqual(queries);
    expect(chunkD1ReusableStoredResultsQueries(queries, 7).map(batch => batch.length))
      .toEqual([7, 7, 7, 7, 7, 7, 7, 4]);
    expect(chunkD1ReusableStoredResultsQueries([])).toEqual([]);
  });
});

describe("D1 stored dual-source result lookup", () => {
  it("uses the owner/verified/match composite index and never mixes owners", () => {
    const queries = buildD1ReusableStoredResultsQueries([
      { owner_id: "owner-a", id: "match-1" },
      { owner_id: "owner-a", id: "match-2" },
      { owner_id: "owner-a", id: "match-1" },
      { owner_id: "owner-b", id: "match-1" },
      { owner_id: "owner-b", id: "match-3" },
    ]);

    expect(queries).toHaveLength(2);
    expect(queries[0]).toEqual({
      sql: "SELECT owner_id, match_id, home_score, away_score, source FROM match_results WHERE owner_id = ? AND verified = 1 AND match_id IN (?,?)",
      bindings: ["owner-a", "match-1", "match-2"],
    });
    expect(queries[1]).toEqual({
      sql: "SELECT owner_id, match_id, home_score, away_score, source FROM match_results WHERE owner_id = ? AND verified = 1 AND match_id IN (?,?)",
      bindings: ["owner-b", "match-1", "match-3"],
    });
  });

  it("keeps every owner-scoped read within the 40-match bind limit", () => {
    const matches = Array.from({ length: 85 }, (_, index) => ({
      owner_id: index < 43 ? "owner-a" : "owner-b",
      id: "match-" + index,
    }));
    const queries = buildD1ReusableStoredResultsQueries(matches);
    expect(queries.map(query => query.bindings.length)).toEqual([41, 4, 41, 3]);
    expect(queries.every(query => query.bindings.length <= 41)).toBe(true);
    expect(queries[0]?.sql).toContain("WHERE owner_id = ? AND verified = 1 AND match_id IN (");
  });
});

describe("D1 coupon-leg lookup by authoritative prediction link", () => {
  it("finds legs even when their stored match_id differs from the canonical fixture", () => {
    const [query] = buildD1CouponLegLookupQueries("owner-1", "canonical-match", [
      "prediction-1",
      "prediction-2",
    ]);

    expect(query).toBeDefined();
    expect(query!.sql).toContain("FROM coupon_legs WHERE owner_id = ? AND (match_id = ? OR prediction_id IN (?,?))");
    expect(query!.sql).toContain("prediction_type, pick");
    expect(query!.sql).toContain("NOT (instr(COALESCE(c.notes, ''), 'GLOBAL_COUPON_SCOPE_V1') > 0");
    expect(query!.bindings).toEqual([
      "owner-1",
      "canonical-match",
      "prediction-1",
      "prediction-2",
    ]);
  });

  it("keeps prediction-ID lookup within the D1 bind-variable limit and preserves the match fallback", () => {
    const ids = Array.from({ length: 95 }, (_, index) => "prediction-" + index);
    const queries = buildD1CouponLegLookupQueries("owner-1", "canonical-match", ids);

    expect(queries.map((query) => query.bindings.length)).toEqual([42, 42, 17]);
    expect(queries.every((query) => query.sql.includes("match_id = ? OR prediction_id IN ("))).toBe(true);
    expect(queries.flatMap((query) => query.bindings.slice(2))).toEqual(ids);
  });

  it("still searches by canonical match ID when no prediction rows are found", () => {
    expect(buildD1CouponLegLookupQueries("owner-1", "canonical-match", [])).toEqual([{
      sql: "SELECT id, coupon_id, prediction_id, status, prediction_type, pick FROM coupon_legs WHERE owner_id = ? AND (match_id = ?) AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = coupon_id AND c.owner_id = coupon_legs.owner_id AND NOT (instr(COALESCE(c.notes, ''), 'GLOBAL_COUPON_SCOPE_V1') > 0 OR COALESCE(c.name, '') LIKE 'MONEYBALL AUTO GLOBAL %'))",
      bindings: ["owner-1", "canonical-match"],
    }]);
  });
});


describe("isolated GLOBAL result/coupon scope", () => {
  it("uses only GLOBAL coupon parent markers in the Global result path", () => {
    const [global] = buildD1CouponLegLookupQueries("owner-1", "global-match", [], "global");
    const [europe] = buildD1CouponLegLookupQueries("owner-1", "europe-match", [], "europe");
    expect(global!.sql).toContain("instr(COALESCE(c.notes, ''), 'GLOBAL_COUPON_SCOPE_V1') > 0");
    expect(global!.sql).toContain("COALESCE(c.name, '') LIKE 'MONEYBALL AUTO GLOBAL %'");
    expect(global!.sql).not.toContain("AND NOT (instr");
    expect(europe!.sql).toContain("AND NOT (instr(COALESCE(c.notes, ''), 'GLOBAL_COUPON_SCOPE_V1') > 0");
  });

  it("can process a verified score once for two isolated coupon namespaces", () => {
    const [both] = buildD1CouponLegLookupQueries("owner-1", "shared-match", [], "both");
    expect(both!.sql).toContain("FROM coupon_legs WHERE owner_id = ?");
    expect(both!.sql).not.toContain("GLOBAL_COUPON_SCOPE_V1");
  });
});

describe("D1 ready coupon reconciliation sweep", () => {
  it("uses an owner-scoped join, valid leg structure and only terminal-ready coupon states", () => {
    const query = buildD1ReadyCouponReconciliationQuery();
    expect(query.sql).toContain("INNER JOIN coupon_legs cl ON cl.coupon_id = c.id AND cl.owner_id = c.owner_id");
    expect(query.sql).toContain("lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play')");
    expect(query.sql).toContain("upper(trim(COALESCE(c.coupon_type, ''))) = 'JACKPOT' AND COUNT(*) BETWEEN 3 AND 20");
    expect(query.sql).toContain("upper(trim(COALESCE(c.coupon_type, ''))) <> 'JACKPOT' AND COUNT(*) = c.target_legs");
    expect(query.sql).toContain("SUM(CASE WHEN lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_')) = 'lost' THEN 1 ELSE 0 END) > 0");
    expect(query.sql).toContain("SUM(CASE WHEN lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_')) NOT IN ('won','lost','void') THEN 1 ELSE 0 END) = 0");
    expect(query.sql).toContain("ORDER BY c.created_at ASC, c.id ASC LIMIT ?");
    expect(query.bindings).toEqual([200]);
  });

  it("bounds the sweep limit and fails safely on invalid requested sizes", () => {
    expect(buildD1ReadyCouponReconciliationQuery(999).bindings).toEqual([200]);
    expect(buildD1ReadyCouponReconciliationQuery(0).bindings).toEqual([1]);
    expect(buildD1ReadyCouponReconciliationQuery(Number.NaN).bindings).toEqual([200]);
  });
});

describe("active coupon settlement readiness diagnostics", () => {
  it("reports active coupon structure and settlement blockers without exposing coupon identities", () => {
    const sql = buildD1CouponReconciliationReadinessQuery();
    expect(sql).toContain("LEFT JOIN coupon_legs cl ON cl.coupon_id = c.id AND cl.owner_id = c.owner_id");
    expect(sql).toContain("COUNT(cl.id) AS actual_legs");
    expect(sql).toContain("coupons_with_pending_legs");
    expect(sql).toContain("coupons_with_lost_legs");
    expect(sql).toContain("ready_for_reconciliation");
    expect(sql).toContain("upper(trim(coupon_type)) = 'JACKPOT'");
    expect(sql).toContain("actual_legs >= 1 AND actual_legs = target_legs");
    expect(sql).toContain("actual_legs BETWEEN 3 AND 20");
    expect(sql).not.toContain("owner_id AS");
    expect(sql).not.toContain("stake");
  });

  it("groups unresolved coupon legs only by stored market, pick and status", () => {
    const sql = buildD1PendingCouponLegSelectionDiagnosticsQuery();
    expect(sql).toContain("prediction_type");
    expect(sql).toContain("pick");
    expect(sql).toContain("COUNT(*) AS legs");
    expect(sql).toContain("NOT IN ('won','lost','void')");
    expect(sql).toContain("GROUP BY cl.prediction_type, cl.pick, lower(replace(replace(COALESCE(cl.status, 'pending'), ' ', '_'), '-', '_'))");
    expect(sql).toContain("LIMIT 20");
    expect(sql).not.toContain("owner_id AS");
    expect(sql).not.toContain("coupon_id AS");
  });
});

describe("pending coupon leg result-pipeline blocker diagnostics", () => {
  it("classifies unresolved legs without returning private match or coupon identifiers", () => {
    const sql = buildD1PendingCouponLegMatchDiagnosticsQuery();
    expect(sql).toContain("LEFT JOIN predictions p ON p.id = cl.prediction_id AND p.owner_id = cl.owner_id");
    expect(sql).toContain("LEFT JOIN matches m ON m.id = COALESCE(p.match_id, cl.match_id)");
    expect(sql).toContain("LEFT JOIN match_results mr ON mr.match_id = COALESCE(p.match_id, cl.match_id)");
    expect(sql).toContain("MISSING_MATCH_ID");
    expect(sql).toContain("MATCH_ROW_MISSING");
    expect(sql).toContain("UNSUPPORTED_MATCH_SOURCE");
    expect(sql).toContain("INVALID_PROVIDER_FIXTURE_ID");
    expect(sql).toContain("OUTSIDE_LOOKBACK");
    expect(sql).toContain("VERIFIED_RESULT_EXISTS");
    expect(sql.indexOf("VERIFIED_RESULT_EXISTS")).toBeLessThan(sql.indexOf("UNSUPPORTED_MATCH_SOURCE"));
    expect(sql).toContain("TERMINAL_MATCH_WITHOUT_VERIFIED_RESULT");
    expect(sql).toContain("PAST_KICKOFF_AWAITING_VERIFIED_RESULT");
    expect(sql).toContain("NOT_YET_KICKED_OFF");
    expect(sql).toContain("COUNT(*) AS legs");
    expect(sql).toContain("MIN(kickoff_at) AS earliest_kickoff_at");
    expect(sql).toContain("MAX(kickoff_at) AS latest_kickoff_at");
    expect(sql).not.toContain("SELECT cl.id");
    expect(sql).not.toContain("owner_id AS");
    expect(sql).not.toContain("home_team");
    expect(sql).not.toContain("away_team");
  });
});

describe("pending coupon Highlightly observation diagnostics", () => {
  it("uses only the latest observation per owner/match and groups recent feed state", () => {
    const sql = buildD1PendingCouponHighlightlyDiagnosticsQuery();
    expect(sql).toContain("LEFT JOIN moneyball_highlightly_observations ho");
    expect(sql).toContain("ho2.owner_id = cl.owner_id AND ho2.match_id = COALESCE(p.match_id, cl.match_id)");
    expect(sql).toContain("ORDER BY ho2.observed_at DESC, ho2.id DESC LIMIT 1");
    expect(sql).toContain("julianday(highlightly_observed_at) >= julianday('now', '-12 hours')");
    expect(sql).toContain("HIGHLIGHTLY_FINAL_AWAITING_SECOND_SOURCE");
    expect(sql).toContain("HIGHLIGHTLY_FINAL_SCORE_INCOMPLETE");
    expect(sql).toContain("HIGHLIGHTLY_OBSERVATION_NOT_FINAL");
    expect(sql).toContain("NO_RECENT_HIGHLIGHTLY_OBSERVATION");
    expect(sql).toContain("COUNT(*) AS legs");
    expect(sql).not.toContain("SELECT ho2.id AS");
    expect(sql).not.toContain("owner_id AS");
    expect(sql).not.toContain("home_team");
    expect(sql).not.toContain("away_team");
    expect(sql).not.toContain("coupon_id AS");
  });
});

describe("stored Highlightly confirmation for pending coupon matches", () => {
  const match = {
    id: "match-1",
    owner_id: "owner-1",
    external_id: "12345",
    source: "API-Football",
    home_team: "Club Brugge",
    away_team: "KAA Gent",
    kickoff_at: "2026-12-18T18:00:00.000Z",
    status: "finished",
  };
  const now = new Date("2026-12-18T18:50:00.000Z");

  const observation = (overrides: Record<string, unknown> = {}) => ({
    owner_id: "owner-1",
    match_id: "match-1",
    highlightly_match_id: "hl-987",
    status_short: "FT",
    home_score: 2,
    away_score: 1,
    kickoff_at: match.kickoff_at,
    observed_at: "2026-12-18T18:40:00.000Z",
    ...overrides,
  });

  it("selects only the newest fresh observation linked to the exact owner and match", () => {
    const selected = selectD1FreshHighlightlyObservation(match, [
      observation({ highlightly_match_id: "hl-old", observed_at: "2026-12-18T17:10:00.000Z", home_score: 1 }),
      observation({ highlightly_match_id: "hl-new", observed_at: "2026-12-18T18:40:00.000Z", home_score: 2 }),
      observation({ owner_id: "other-owner", highlightly_match_id: "foreign-owner" }),
      observation({ match_id: "other-match", highlightly_match_id: "foreign-match" }),
    ], now);

    expect(selected).toMatchObject({
      source: "Highlightly",
      fixture_id: "hl-new",
      external_match_id: "hl-new",
      status_short: "FT",
      home_team: "Club Brugge",
      away_team: "KAA Gent",
      home_score: 2,
      away_score: 1,
    });
  });

  it("rejects stale, future and kickoff-mismatched observations", () => {
    expect(selectD1FreshHighlightlyObservation(match, [
      observation({ observed_at: "2026-12-18T06:00:00.000Z" }),
    ], now)).toBeNull();

    expect(selectD1FreshHighlightlyObservation(match, [
      observation({ observed_at: "2026-12-18T19:00:00.000Z" }),
    ], now)).toBeNull();

    expect(selectD1FreshHighlightlyObservation(match, [
      observation({ kickoff_at: "2026-12-18T08:00:00.000Z" }),
    ], now)).toBeNull();
  });

  it("does not fall back to an older valid row when the latest row has a mismatched kickoff", () => {
    expect(selectD1FreshHighlightlyObservation(match, [
      observation({ highlightly_match_id: "hl-valid-old", observed_at: "2026-12-18T18:20:00.000Z" }),
      observation({ highlightly_match_id: "hl-new-invalid", observed_at: "2026-12-18T18:45:00.000Z", kickoff_at: "2026-12-18T08:00:00.000Z" }),
    ], now)).toBeNull();
  });

  it("confirms a stored Highlightly score only when the independent primary feed agrees", () => {
    const highlightly = selectD1FreshHighlightlyObservation(match, [observation()], now);
    expect(highlightly).not.toBeNull();
    const espn: PublicScoreFixture[] = [{
      source: "ESPN",
      fixture_id: "espn-1",
      external_match_id: "esp.1:espn-1",
      status_short: "FT",
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: 2,
      away_score: 1,
    }];
    expect(confirmPublicResult(match, espn, highlightly ? [highlightly] : [])).toEqual({
      home: 2, away: 1, status: "finished",
    });
  });

  it("does not override a score or terminal-state disagreement with Highlightly", () => {
    const highlightly = selectD1FreshHighlightlyObservation(match, [observation()], now);
    const conflictingScore: PublicScoreFixture[] = [{
      source: "FootyNomad",
      fixture_id: "fn-1",
      external_match_id: "fn-1",
      status_short: "FT",
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: 3,
      away_score: 1,
    }];
    const liveStatus: PublicScoreFixture[] = [{
      ...conflictingScore[0]!,
      status_short: "2H",
      home_score: 2,
    }];
    expect(confirmPublicResult(match, conflictingScore, highlightly ? [highlightly] : [])).toBeNull();
    expect(confirmPublicResult(match, liveStatus, highlightly ? [highlightly] : [])).toBeNull();
  });
});

describe("independent alternate pair confirmation when both primary feeds are missing", () => {
  const match = {
    id: "match-1",
    owner_id: "owner-1",
    external_id: "12345",
    source: "API-Football",
    home_team: "Club Brugge",
    away_team: "KAA Gent",
    kickoff_at: "2026-12-18T18:00:00.000Z",
  };

  function fixture(source: PublicScoreFixture["source"], home = 2, away = 1, status = "FT"): PublicScoreFixture {
    return {
      source,
      fixture_id: source + "-1",
      external_match_id: source + "-1",
      status_short: status,
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: home,
      away_score: away,
    };
  }

  it("confirms two distinct exact alternate providers without Highlightly", () => {
    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("OpenLigaDB")] },
      { fixtures: [fixture("SportScore")] },
    ])).toEqual({
      result: { home: 2, away: 1, status: "finished" },
      confirmedBy: "OpenLigaDB+SportScore",
      failure: null,
    });
  });

  it("uses FootballDataOrg as a distinct non-API-Football confirmation source", () => {
    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("FootballDataOrg")] },
      { fixtures: [fixture("OpenLigaDB")] },
    ])).toMatchObject({
      result: { home: 2, away: 1, status: "finished" },
      confirmedBy: "FootballDataOrg+OpenLigaDB",
      failure: null,
    });
    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("FootballDataOrg")] },
      { fixtures: [fixture("SportScore", 3, 1)] },
    ]).failure).toBe("INDEPENDENT_ALTERNATE_SCORE_OR_STATUS_MISMATCH");
  });

  it("allows an exact TheSportsDB daily observation to confirm another distinct provider", () => {
    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("OpenLigaDB")] },
      { fixtures: [fixture("TheSportsDB")] },
    ])).toEqual({
      result: { home: 2, away: 1, status: "finished" },
      confirmedBy: "OpenLigaDB+TheSportsDB",
      failure: null,
    });
  });

  it("uses OpenMatchday consensus as one independent observation", () => {
    expect(confirmD1IndependentAlternatePair(match, [
      {
        fixtures: [
          fixture("OpenMatchday-fixturedl"),
          fixture("OpenMatchday-soccerway"),
        ],
        allowOpenMatchdayConsensus: true,
      },
      { fixtures: [fixture("SportScore")] },
    ])).toMatchObject({
      result: { home: 2, away: 1, status: "finished" },
      confirmedBy: "OpenMatchday-fixturedl+SportScore",
      failure: null,
    });
  });

  it("rejects conflicting scores, duplicate rows and same-provider duplicates", () => {
    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("OpenLigaDB")] },
      { fixtures: [fixture("SportScore", 3, 1)] },
    ]).failure).toBe("INDEPENDENT_ALTERNATE_SCORE_OR_STATUS_MISMATCH");

    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("OpenLigaDB"), fixture("OpenLigaDB")] },
      { fixtures: [fixture("SportScore")] },
    ]).failure).toBe("INDEPENDENT_RESULT_MATCH_NOT_UNIQUE");

    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("OpenLigaDB")] },
      { fixtures: [fixture("OpenLigaDB")] },
    ]).failure).toBe("INDEPENDENT_RESULT_PROVIDER_NOT_DISTINCT");
  });

  it("never confirms from one alternate provider alone", () => {
    expect(confirmD1IndependentAlternatePair(match, [
      { fixtures: [fixture("SportScore")] },
      { fixtures: [] },
    ])).toEqual({ result: null, confirmedBy: null, failure: null });
  });
});

describe("stored Highlightly plus alternate independent-source confirmation", () => {
  const match = {
    id: "match-1",
    owner_id: "owner-1",
    external_id: "12345",
    source: "API-Football",
    home_team: "Club Brugge",
    away_team: "KAA Gent",
    kickoff_at: "2026-12-18T18:00:00.000Z",
  };
  const highlightly: PublicScoreFixture = {
    source: "Highlightly",
    fixture_id: "hl-1",
    external_match_id: "hl-1",
    status_short: "FT",
    kickoff_at: match.kickoff_at,
    home_team: match.home_team,
    away_team: match.away_team,
    home_score: 2,
    away_score: 1,
  };

  function alternate(
    source: PublicScoreFixture["source"],
    homeScore = 2,
    awayScore = 1,
    status = "FT",
  ): PublicScoreFixture {
    return {
      source,
      fixture_id: source + "-1",
      external_match_id: source + "-1",
      status_short: status,
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: homeScore,
      away_score: awayScore,
    };
  }

  it("confirms Highlightly with one exact OpenLigaDB result when both primary feeds are missing", () => {
    const selected = confirmD1StoredHighlightlyWithAlternates(match, highlightly, [
      { fixtures: [alternate("OpenLigaDB")] },
      { fixtures: [alternate("OpenMatchday-fixturedl" as PublicScoreFixture["source"])] },
    ]);
    expect(selected).toEqual({
      result: { home: 2, away: 1, status: "finished" },
      confirmedBy: "OpenLigaDB+Highlightly",
      failure: null,
    });
  });

  it("accepts OpenMatchday only when its independent upstream consensus agrees", () => {
    const selected = confirmD1StoredHighlightlyWithAlternates(match, highlightly, [
      {
        fixtures: [
          alternate("OpenMatchday-fixturedl" as PublicScoreFixture["source"]),
          alternate("OpenMatchday-soccerway" as PublicScoreFixture["source"]),
        ],
        allowOpenMatchdayConsensus: true,
      },
    ]);
    expect(selected).toEqual({
      result: { home: 2, away: 1, status: "finished" },
      confirmedBy: "OpenMatchday-fixturedl+Highlightly",
      failure: null,
    });
  });

  it("rejects a conflicting alternate result and does not continue to a later provider", () => {
    const selected = confirmD1StoredHighlightlyWithAlternates(match, highlightly, [
      { fixtures: [alternate("OpenLigaDB", 3, 1)] },
      { fixtures: [alternate("TheSportsDB")] },
    ]);
    expect(selected).toEqual({
      result: null,
      confirmedBy: null,
      failure: "HIGHLIGHTLY_ALTERNATE_SCORE_OR_STATUS_MISMATCH",
    });
  });

  it("rejects duplicate exact alternate rows and non-final alternate observations", () => {
    expect(confirmD1StoredHighlightlyWithAlternates(match, highlightly, [
      { fixtures: [alternate("OpenLigaDB"), alternate("OpenLigaDB")] },
    ]).failure).toBe("INDEPENDENT_RESULT_MATCH_NOT_UNIQUE");

    expect(confirmD1StoredHighlightlyWithAlternates(match, highlightly, [
      { fixtures: [alternate("TheSportsDB", 2, 1, "LIVE")] },
    ]).failure).toBe("INDEPENDENT_RESULT_NOT_FINAL");
  });

  it("uses TheSportsDB only after earlier alternate feeds return no exact fixture", () => {
    const selected = confirmD1StoredHighlightlyWithAlternates(match, highlightly, [
      { fixtures: [] },
      { fixtures: [], allowOpenMatchdayConsensus: true },
      { fixtures: [alternate("TheSportsDB")] },
    ]);
    expect(selected).toEqual({
      result: { home: 2, away: 1, status: "finished" },
      confirmedBy: "TheSportsDB+Highlightly",
      failure: null,
    });
  });

  it("never confirms without a stored Highlightly observation", () => {
    expect(confirmD1StoredHighlightlyWithAlternates(match, null, [
      { fixtures: [alternate("OpenLigaDB")] },
    ])).toEqual({
      result: null,
      confirmedBy: null,
      failure: "HIGHLIGHTLY_OBSERVATION_MISSING",
    });
  });
});

describe("active coupon settlement retry selection", () => {
  it("loads both current and historical API-Football fixture source aliases", () => {
    const query = buildD1MatchesByPendingIdsQuery(
      ["match-1", "match-2"],
      "2026-12-18T06:00:00.000Z",
      "2026-06-21T06:00:00.000Z",
    );
    expect(query.sql).toContain("lower(source) IN ('api-football','api-football-history')");
    expect(query.sql).toContain("external_id GLOB '[0-9]*'");
    expect(query.sql).toContain("id IN (?,?)");
    expect(query.sql).not.toContain("NOT EXISTS");
    expect(query.bindings).toEqual([
      "2026-12-18T06:00:00.000Z",
      "2026-06-21T06:00:00.000Z",
      "match-1",
      "match-2",
    ]);
    expect(() => buildD1MatchesByPendingIdsQuery(
      Array.from({ length: 41 }, (_, index) => "match-" + index),
      "2026-12-18T06:00:00.000Z",
      "2026-06-21T06:00:00.000Z",
    )).toThrow("safe D1 bind-variable batch size");
  });

  it("enqueues every leg while its parent coupon remains active, including already-settled legs", () => {
    const sql = buildD1PendingCouponMatchJoin();
    expect(sql).toContain("INNER JOIN coupons c");
    expect(sql).toContain("c.id = cl.coupon_id AND c.owner_id = cl.owner_id");
    expect(sql).toContain("lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play')");
    expect(sql).toContain("lower(COALESCE(c.status, '')) = 'lost'");
    expect(sql).toContain("NOT IN ('won','lost','void')");
    expect(sql).toContain("COALESCE(p.match_id, cl.match_id)");
  });
});


describe("safe reuse of persisted dual-source results", () => {
  it("reuses only a valid score whose source names two distinct providers", () => {
    expect(isReusableD1VerifiedResult("FootyNomad+ESPN", 2, 1)).toBe(true);
    expect(isReusableD1VerifiedResult("FootyNomad+Highlightly", 0, 0)).toBe(true);
  });

  it("rejects single-source, duplicate-source and invalid-score history", () => {
    expect(isReusableD1VerifiedResult("API-Football", 2, 1)).toBe(false);
    expect(isReusableD1VerifiedResult("FootyNomad+FootyNomad", 2, 1)).toBe(false);
    expect(isReusableD1VerifiedResult("FootyNomad+ESPN", -1, 1)).toBe(false);
    expect(isReusableD1VerifiedResult("FootyNomad+ESPN", 2, 1.5)).toBe(false);
    expect(isReusableD1VerifiedResult("FootyNomad+ESPN", null, 1)).toBe(false);
    expect(isReusableD1VerifiedResult("UnknownFeed+ESPN", 2, 1)).toBe(false);
  });
});

describe("fair result date scheduling for coupon settlement", () => {
  it("prioritizes coupon-linked fixtures by original coupon creation time", () => {
    const query = buildD1OldestPendingCouponMatchesQuery(500);
    expect(query.sql).toContain("GROUP BY COALESCE(p.match_id, cl.match_id)");
    expect(query.sql).toContain("ORDER BY MIN(c.created_at) ASC, match_id ASC LIMIT ?");
    expect(query.sql).toContain("lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play')");
    expect(query.bindings).toEqual([400]);
  });

  it("sweeps only active, structurally complete coupons with a lost leg or all terminal leg outcomes", () => {
    const query = buildD1ReadyCouponReconciliationQuery(999);
    expect(query.sql).toContain("INNER JOIN coupon_legs cl ON cl.coupon_id = c.id AND cl.owner_id = c.owner_id");
    expect(query.sql).toContain("lower(COALESCE(c.status, 'pending')) IN ('pending','open','in_play')");
    expect(query.sql).toContain("COUNT(*) BETWEEN 3 AND 20");
    expect(query.sql).toContain("COUNT(*) = c.target_legs");
    expect(query.sql).toContain("upper(trim(COALESCE(c.coupon_type, ''))) = 'JACKPOT'");
    expect(query.sql).toContain("upper(trim(COALESCE(c.coupon_type, ''))) <> 'JACKPOT'");
    expect(query.sql).toContain("= 'lost' THEN 1 ELSE 0 END) > 0");
    expect(query.sql).toContain("NOT IN ('won','lost','void') THEN 1 ELSE 0 END) = 0");
    expect(query.bindings).toEqual([200]);
  });

  it("uses a bounded positive reconciliation batch size", () => {
    expect(buildD1ReadyCouponReconciliationQuery(0).bindings).toEqual([1]);
    expect(buildD1ReadyCouponReconciliationQuery(Number.NaN).bindings).toEqual([200]);
  });

  it("rotates the background date window so a missing old feed cannot starve newer dates", () => {
    const dates = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
    expect(selectFairD1ResultDates(dates, [], 0, 4)).toEqual([
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17",
    ]);
    expect(selectFairD1ResultDates(dates, [], 1, 4)).toEqual([
      "2026-12-18", "2026-12-14", "2026-12-15", "2026-12-16",
    ]);
  });

  it("reserves half the date budget for active coupons and rotates both queues", () => {
    const dates = [
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17",
      "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21",
    ];
    const couponDates = ["2026-12-17", "2026-12-16", "2026-12-15", "2026-12-14"];
    expect(selectFairD1ResultDates(dates, couponDates, 0, 4)).toEqual([
      "2026-12-17", "2026-12-16", "2026-12-18", "2026-12-19",
    ]);
    expect(selectFairD1ResultDates(dates, couponDates, 1, 4)).toEqual([
      "2026-12-15", "2026-12-14", "2026-12-20", "2026-12-21",
    ]);
  });

  it("deduplicates dates, ignores malformed or unavailable coupon dates, and respects limits", () => {
    expect(selectFairD1ResultDates([
      "2026-12-17", "2026-12-17", "bad", "2026-12-18",
    ], ["bad", "2026-12-19"], 0, 4)).toEqual(["2026-12-17", "2026-12-18"]);
    expect(selectFairD1ResultDates(["2026-12-17"], [], 0, 0)).toEqual([]);
  });
});


describe("API-Football independent source selection", () => {
  const match = {
    external_id: "1558707",
    kickoff_at: "2026-12-17T19:00:00.000Z",
    home_team: "Club Brugge",
    away_team: "KAA Gent",
  };

  function openMatchdayFixture(
    source: "OpenMatchday-fixturedl" | "OpenMatchday-soccerway" | "OpenMatchday-fd.co.uk",
    homeScore = 2,
    awayScore = 1,
  ) {
    return {
      source,
      fixture_id: source,
      external_match_id: source,
      status_short: "FT",
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: homeScore,
      away_score: awayScore,
    } as const;
  }

  it("accepts multiple independent OpenMatchday rows when all upstreams agree", () => {
    const fixtures = [
      openMatchdayFixture("OpenMatchday-fixturedl"),
      openMatchdayFixture("OpenMatchday-soccerway"),
      openMatchdayFixture("OpenMatchday-fd.co.uk"),
    ];
    const selected = selectIndependentResultForMatch(match, fixtures, true);
    expect(selected.failure).toBeNull();
    expect(selected.fixture).toMatchObject({
      source: "OpenMatchday-fixturedl",
      status_short: "FT",
      home_score: 2,
      away_score: 1,
    });
  });

  it("rejects conflicting OpenMatchday upstream scores", () => {
    const selected = selectIndependentResultForMatch(match, [
      openMatchdayFixture("OpenMatchday-fixturedl"),
      openMatchdayFixture("OpenMatchday-soccerway", 3, 1),
    ], true);
    expect(selected).toEqual({ fixture: null, failure: "OPENMATCHDAY_SOURCE_CONFLICT" });
  });

  it("rejects duplicate OpenMatchday rows from the same upstream", () => {
    const selected = selectIndependentResultForMatch(match, [
      openMatchdayFixture("OpenMatchday-fixturedl"),
      { ...openMatchdayFixture("OpenMatchday-fixturedl"), fixture_id: "duplicate" },
    ], true);
    expect(selected).toEqual({ fixture: null, failure: "OPENMATCHDAY_MATCH_NOT_UNIQUE" });
  });

  it("keeps duplicate rows from non-aggregated providers ambiguous", () => {
    const fixture = {
      ...openMatchdayFixture("OpenMatchday-fixturedl"),
      source: "ESPN" as const,
    };
    const selected = selectIndependentResultForMatch(match, [fixture, fixture]);
    expect(selected).toEqual({ fixture: null, failure: "INDEPENDENT_RESULT_MATCH_NOT_UNIQUE" });
  });
});
