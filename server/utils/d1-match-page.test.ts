import { describe, expect, it } from "vitest";
import { D1_EUROPE_MATCHES_CORE_SELECT, D1_EUROPE_MATCHES_SELECT, D1_MATCHES_SELECT, d1MatchesSelectBindings, filterD1MatchRowsForScope, latestD1MatchPredictions } from "./d1-match-page";

describe("D1 match-page shard prediction merge", () => {
  it("keeps the newest match/market/selection row regardless of database order", () => {
    const rows = [
      { id: "main-old", match_id: "match-1", market: "1X2", selection: "1", created_at: "2026-12-17T08:00:00.000Z" },
      { id: "main-other", match_id: "match-1", market: "1X2", selection: "X", created_at: "2026-12-17T08:02:00.000Z" },
      { id: "shard-a-new", match_id: "match-1", market: "1X2", selection: "1", created_at: "2026-12-17T09:00:00.000Z" },
      { id: "shard-b", match_id: "match-2", market: "GOALS", selection: "OVER_2.5", created_at: "2026-12-17T08:30:00.000Z" },
    ];

    expect(latestD1MatchPredictions(rows).map((row) => row["id"])).toEqual([
      "shard-a-new",
      "shard-b",
      "main-other",
    ]);
  });

  it("keeps Global Beta shadow analysis separate from a same-market Europe prediction", () => {
    const rows = [
      { id: "europe", match_id: "match-1", model_version: "MONEYBALL D1 POISSON 1.0", market: "1X2", selection: "1", created_at: "2026-12-17T08:00:00.000Z" },
      { id: "global", match_id: "match-1", model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA", market: "1X2", selection: "1", probability: 71.2, created_at: "2026-12-17T09:00:00.000Z", decision_status: "ANALYSIS_ONLY", rejection_reason: null, data_coverage: { global_analysis_only: true, model_method: "POISSON" } },
    ];
    expect(latestD1MatchPredictions(rows).map(row => row["id"])).toEqual(["global", "europe"]);
  });

  it("does not display legacy Global Beta placeholders as forecasts", () => {
    const rows = [
      { id: "global-empty", match_id: "match-1", model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA", market: "1X2", selection: "—", probability: null, created_at: "2026-12-17T10:00:00.000Z", data_coverage: { global_analysis_only: true, model_method: "NOT_CALCULATED" } },
      { id: "global-real", match_id: "match-1", model_version: "MONEYBALL D1 POISSON 1.0 GLOBAL_BETA", market: "1X2", selection: "1", probability: 71.2, created_at: "2026-12-17T09:00:00.000Z", rejection_reason: null, decision_status: "ANALYSIS_ONLY", data_coverage: { global_analysis_only: true, model_method: "POISSON" } },
      { id: "europe-empty", match_id: "match-2", model_version: "MONEYBALL D1 POISSON 1.0", market: "1X2", selection: "—", probability: null, created_at: "2026-12-17T08:00:00.000Z" },
    ];
    expect(latestD1MatchPredictions(rows).map(row => row["id"])).toEqual(["global-real", "europe-empty"]);
  });

  it("uses a deterministic id tie-breaker and treats missing dates as oldest", () => {
    const rows = [
      { id: "oldest", match_id: "m", market: "GOALS", selection: "UNDER_2.5" },
      { id: "a", match_id: "m", market: "GOALS", selection: "UNDER_2.5", created_at: "2026-12-17T08:00:00.000Z" },
      { id: "z", match_id: "m", market: "GOALS", selection: "UNDER_2.5", created_at: "2026-12-17T08:00:00.000Z" },
    ];

    expect(latestD1MatchPredictions(rows).map((row) => row["id"])).toEqual(["z"]);
  });
});


describe("D1 match results query", () => {
  it("joins only verified final scores and keeps the fixture owner scope", () => {
    expect(D1_MATCHES_SELECT).toMatch(/LEFT JOIN match_results/i);
    expect(D1_MATCHES_SELECT).toMatch(/r\.verified\s*=\s*1/i);
    expect(D1_MATCHES_SELECT).toMatch(/r\.owner_id\s*=\s*m\.owner_id/i);
    expect(D1_MATCHES_SELECT).toMatch(/WHERE m\.owner_id\s*=\s*\?/i);
    expect(D1_MATCHES_SELECT).toContain("r.home_score AS result_home_score");
    expect(D1_MATCHES_SELECT).toContain("r.away_score AS result_away_score");
    expect(D1_MATCHES_SELECT).toContain("matches_owner_kickoff_date_idx");
    expect(D1_MATCHES_SELECT).toContain("matches_owner_kickoff_day_expr_idx");
    expect(D1_MATCHES_SELECT).toContain("UNION ALL");
    expect(D1_MATCHES_SELECT).not.toContain(" OR substr(m.kickoff_at, 1, 10)");
    expect(D1_MATCHES_SELECT).toMatch(/s\.source\s+AS\s+scan_source/i);
    expect(D1_MATCHES_SELECT).toMatch(/LEFT JOIN scan_runs s/i);
    expect(D1_MATCHES_SELECT).toMatch(/s\.owner_id\s*=\s*m\.owner_id/i);
  });
});


describe("D1 match-page day query bindings", () => {
  it("binds both disjoint day-index branches without broadening the owner scope", () => {
    expect(d1MatchesSelectBindings("owner-1", "2027-01-02")).toEqual([
      "owner-1",
      "2027-01-02",
      "owner-1",
      "2027-01-02",
      "2027-01-02",
    ]);
  });
});


describe("D1 match-page scope before prediction fan-out", () => {
  const fixtures = [
    { id: "england", country: "England", competition: "Premier League", scan_source: "API-Football Europe + D1 Poisson" },
    { id: "belgium", country: "Belgium", competition: "First Division A", scan_source: "API-Football Europe + D1 Poisson" },
    { id: "usa", country: "United States", competition: "Major League Soccer", scan_source: "API-Football Global Beta · analysis only" },
    { id: "cyprus-uefa", country: "Cyprus", competition: "UEFA Champions League", scan_source: "API-Football Europe + D1 Poisson" },
    { id: "turkey-domestic", country: "Turkey", competition: "Super Lig", scan_source: "API-Football Europe + D1 Poisson" },
  ];

  it("filters EUROPA fixture IDs using the same geographic-Europe and UEFA rule as the page", () => {
    expect(filterD1MatchRowsForScope(fixtures, "europe").map(row => row["id"])).toEqual([
      "england", "belgium", "cyprus-uefa",
    ]);
    expect(filterD1MatchRowsForScope(fixtures, "europe_tomorrow").map(row => row["id"])).toEqual([
      "england", "belgium", "cyprus-uefa",
    ]);
  });

  it("does not alter GLOBAL or unscoped match selection", () => {
    expect(filterD1MatchRowsForScope(fixtures, "global")).toEqual(fixtures);
    expect(filterD1MatchRowsForScope(fixtures, null)).toEqual(fixtures);
  });
});



describe("D1 EUROPA match reads", () => {
  it("pushes the canonical Europe and UEFA scope into both indexed SQL branches", () => {
    expect(D1_EUROPE_MATCHES_SELECT).not.toBe(D1_MATCHES_SELECT);
    expect(D1_EUROPE_MATCHES_SELECT.match(/lower\\(trim\\(m\\.country\\)\\) IN \\(/g)).toHaveLength(2);
    expect(D1_EUROPE_MATCHES_SELECT.match(/lower\\(trim\\(m\\.competition\\)\\) LIKE '%uefa%'/g)).toHaveLength(2);
    expect(D1_EUROPE_MATCHES_SELECT).toContain("matches_owner_kickoff_date_idx");
    expect(D1_EUROPE_MATCHES_SELECT).toContain("matches_owner_kickoff_day_expr_idx");
    expect(D1_EUROPE_MATCHES_SELECT).toContain("LIMIT 500");
    expect(D1_EUROPE_MATCHES_SELECT).not.toContain("LIMIT 5000");
  });

  it("provides an emergency EUROPA query without historical joins or result fan-out", () => {
    expect(D1_EUROPE_MATCHES_CORE_SELECT).toContain("matches_owner_kickoff_date_idx");
    expect(D1_EUROPE_MATCHES_CORE_SELECT).toContain("matches_owner_kickoff_day_expr_idx");
    expect(D1_EUROPE_MATCHES_CORE_SELECT).toContain("lower(trim(m.country)) IN (");
    expect(D1_EUROPE_MATCHES_CORE_SELECT).toContain("lower(trim(m.competition)) LIKE '%uefa%'");
    expect(D1_EUROPE_MATCHES_CORE_SELECT).not.toContain("JOIN match_results");
    expect(D1_EUROPE_MATCHES_CORE_SELECT).not.toContain("JOIN scan_runs");
    expect(D1_EUROPE_MATCHES_CORE_SELECT).toContain("LIMIT 500");
  });
});

