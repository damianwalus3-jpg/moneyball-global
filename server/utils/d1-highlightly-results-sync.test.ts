import { describe, expect, it } from "vitest";
import { buildD1HighlightlyCursorDateQuery, clearD1HighlightlyPaginationCursor, D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET, fetchHighlightly, getD1HighlightlyCandidateWindows, getD1HighlightlyCursorDateUtcBounds, getHighlightlyDiagnosticTeamSimilarity, inspectHighlightlyMatches, mergeD1HighlightlyCandidates, parseD1HighlightlyPaginationCursor, parseHighlightlyMatches, readD1HighlightlyPaginationCursor, saveD1HighlightlyPaginationCursor, selectD1HighlightlyResultDate, summarizeD1HighlightlyPaginationCursor, summarizeD1HighlightlyRunHistory } from "./d1-highlightly-results-sync";
import type { D1DatabaseBinding, D1Result, D1Statement } from "./d1-auth";

const match = {
  external_id: "123",
  kickoff_at: "2026-12-17T19:00:00.000Z",
  home_team: "Club Brugge",
  away_team: "KAA Gent",
};

describe("Highlightly cursor-date recovery outside the rotating batch", () => {
  it("builds a conservative UTC window for Brussels winter and summer dates", () => {
    expect(getD1HighlightlyCursorDateUtcBounds("2026-12-20")).toEqual({
      fromIso: "2026-12-19T22:00:00.000Z",
      toIso: "2026-12-21T02:00:00.000Z",
    });
    expect(getD1HighlightlyCursorDateUtcBounds("2026-07-20")).toEqual({
      fromIso: "2026-07-19T22:00:00.000Z",
      toIso: "2026-07-21T02:00:00.000Z",
    });
  });

  it("rejects malformed or impossible Brussels dates", () => {
    expect(getD1HighlightlyCursorDateUtcBounds("2026-02-30")).toBeNull();
    expect(getD1HighlightlyCursorDateUtcBounds("2026/12/20")).toBeNull();
  });

  it("loads only pending API-Football fixtures with exact date post-filtering required", () => {
    const query = buildD1HighlightlyCursorDateQuery(
      "2026-12-20",
      "2026-12-21T22:00:00.000Z",
    );
    expect(query).not.toBeNull();
    expect(query!.bindings).toEqual([
      "2026-12-21T22:00:00.000Z",
      "2026-12-19T22:00:00.000Z",
      "2026-12-21T02:00:00.000Z",
    ]);
    expect(query!.sql).toContain("source = 'API-Football'");
    expect(query!.sql).toContain("external_id GLOB '[0-9]*'");
    expect(query!.sql).toContain("mr.verified = 1");
    expect(query!.sql).toContain("LIMIT 1000");
  });

  it("rejects invalid input rather than issuing a wide cursor-date query", () => {
    expect(buildD1HighlightlyCursorDateQuery("2026-02-30", "2026-12-21T22:00:00.000Z")).toBeNull();
    expect(buildD1HighlightlyCursorDateQuery("2026-12-20", "not-a-date")).toBeNull();
  });

  it("merges cursor-date fixtures even when they are absent from the rotating page", () => {
    const rotatingBatch = [{ id: "rotation-a", kickoff_at: "2026-12-21T11:00:00.000Z" }];
    const cursorDate = [{ id: "saved-date", kickoff_at: "2026-12-20T12:00:00.000Z" }];
    const merged = mergeD1HighlightlyCandidates([], rotatingBatch, [], cursorDate);
    expect(merged.map((row) => row.id)).toEqual(["rotation-a", "saved-date"]);
  });
});

describe("Highlightly active-coupon lookback", () => {
  it("keeps normal background lookback at seven days and active coupons at 180 days", () => {
    const now = new Date("2026-12-21T21:30:00.000Z");
    const windows = getD1HighlightlyCandidateWindows(now);
    expect(windows.generalFromIso).toBe("2026-12-14T21:30:00.000Z");
    expect(windows.couponFromIso).toBe("2026-06-24T21:30:00.000Z");
  });

  it("merges old active-coupon fixtures into the recent queue without duplicates", () => {
    const recent = [{ id: "recent-1", kickoff_at: "2026-12-19T18:00:00.000Z" }];
    const pending = [{ id: "pending-1", kickoff_at: "2026-12-18T18:00:00.000Z" }];
    const coupons = [
      { id: "coupon-old", kickoff_at: "2026-09-10T18:00:00.000Z" },
      { id: "recent-1", kickoff_at: "2026-12-19T18:00:00.000Z" },
    ];
    const merged = mergeD1HighlightlyCandidates(recent, pending, coupons);
    expect(merged.map((row) => row.id)).toEqual(["recent-1", "pending-1", "coupon-old"]);
    expect(merged.filter((row) => row.id === "recent-1")).toHaveLength(1);
  });

  it("can prioritize an older coupon date outside the general seven-day batch", () => {
    const dates = ["2026-12-19", "2026-09-10"];
    const couponDates = ["2026-09-10"];
    expect(selectD1HighlightlyResultDate(dates, couponDates, 0)).toBe("2026-09-10");
  });
});

describe("Highlightly selected-date audit metrics", () => {
  it("reports selected active-coupon dates and the count of coupon-linked fixtures in that date", () => {
    const dates = ["2026-12-17", "2026-09-10"];
    const couponDates = ["2026-09-10"];
    const selected = selectD1HighlightlyResultDate(dates, couponDates, 0);
    expect(selected).toBe("2026-09-10");
    const matchesByDate = [
      { id: "coupon-1", kickoff_at: "2026-09-10T12:00:00.000Z" },
      { id: "coupon-2", kickoff_at: "2026-09-10T13:00:00.000Z" },
      { id: "background-1", kickoff_at: "2026-09-10T14:00:00.000Z" },
    ];
    const couponIds = new Set(["coupon-1", "coupon-2"]);
    const selectedMatches = matchesByDate.filter((match) => match.kickoff_at.slice(0, 10) === selected);
    expect(couponDates.includes(selected!)).toBe(true);
    expect(selectedMatches.filter((match) => couponIds.has(match.id))).toHaveLength(2);
  });
});

describe("Highlightly result parser", () => {
  it("parses a finished match and exact score", () => {
    const result = parseHighlightlyMatches({
      data: [{
        id: 98765,
        date: "2026-12-17T19:00:00.000Z",
        homeTeam: { name: "Club Brugge" },
        awayTeam: { name: "KAA Gent" },
        state: { description: "Finished", score: { current: "2 - 1" } },
      }],
    }, "2026-12-17", [match]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      source: "Highlightly", fixture_id: "98765", status_short: "FT",
      home_score: 2, away_score: 1,
    });
  });

  it("parses statuses without treating live scores as final", () => {
    const result = parseHighlightlyMatches({
      data: [{
        id: 98766, date: "2026-12-17T19:00:00.000Z",
        homeTeam: { name: "Club Brugge" }, awayTeam: { name: "KAA Gent" },
        state: { description: "Second half", score: { current: "1 - 0" } },
      }],
    }, "2026-12-17", [match]);
    expect(result[0]).toMatchObject({ status_short: "2H", home_score: 1, away_score: 0 });
  });

  it("rejects ambiguous, mismatched and malformed fixtures", () => {
    const event = {
      id: 1, date: "2026-12-17T19:00:00.000Z",
      homeTeam: { name: "Club Brugge" }, awayTeam: { name: "KAA Gent" },
      state: { description: "Finished", score: { current: "2 - 1" } },
    };
    expect(parseHighlightlyMatches({ data: [event, event] }, "2026-12-17", [match])).toHaveLength(0);
    expect(parseHighlightlyMatches({ data: [{ ...event, awayTeam: { name: "Anderlecht" } }] }, "2026-12-17", [match])).toHaveLength(0);
    expect(parseHighlightlyMatches({ data: [{ ...event, state: { description: "Finished", score: { current: "2-1x" } } }] }, "2026-12-17", [match])[0]?.home_score).toBeNull();
    expect(parseHighlightlyMatches({ data: [event] }, "2026-12-18", [match])).toHaveLength(0);
  });

  it("distinguishes missing team matches from kickoff mismatches and ambiguity", () => {
    const event = {
      id: 98770,
      date: "2026-12-17T19:00:00.000Z",
      homeTeam: { name: "Club Brugge" },
      awayTeam: { name: "KAA Gent" },
      state: { description: "Finished", score: { current: "2 - 1" } },
    };

    const missingTeams = inspectHighlightlyMatches({
      data: [{ ...event, awayTeam: { name: "Anderlecht" } }],
    }, "2026-12-17", [match]);
    expect(missingTeams.diagnostics).toMatchObject({
      provider_events_received: 1,
      provider_events_parsed_for_date: 1,
      d1_candidates_for_date: 1,
      candidate_no_team_match: 1,
      candidate_team_pairs_found: 0,
      matched_fixtures: 0,
    });

    const kickoffMismatch = inspectHighlightlyMatches({
      data: [{ ...event, date: "2026-12-17T08:00:00.000Z" }],
    }, "2026-12-17", [match]);
    expect(kickoffMismatch.diagnostics).toMatchObject({
      candidate_team_pairs_found: 1,
      candidate_kickoff_matches: 0,
      candidate_kickoff_mismatch: 1,
      matched_fixtures: 0,
    });

    const ambiguous = inspectHighlightlyMatches({
      data: [event, { ...event, id: 98771 }],
    }, "2026-12-17", [match]);
    expect(ambiguous.diagnostics).toMatchObject({
      candidate_team_pairs_found: 1,
      candidate_kickoff_matches: 1,
      candidate_ambiguous_matches: 1,
      matched_fixtures: 0,
    });
  });

  it("does not accept an invalid envelope", () => {
    expect(parseHighlightlyMatches({ matches: [] }, "2026-12-17", [match])).toEqual([]);
  });

  it("uses the same verified club aliases as FootyNomad when matching Highlightly", () => {
    const aliasMatch = {
      ...match,
      home_team: "OH Leuven",
      away_team: "Sint-Truiden",
    };
    const result = inspectHighlightlyMatches({
      data: [{
        id: 98772,
        date: "2026-12-17T19:00:00.000Z",
        homeTeam: { name: "Oud-Heverlee Leuven" },
        awayTeam: { name: "St Truiden" },
        state: { description: "Finished", score: { current: "1 - 0" } },
      }],
    }, "2026-12-17", [aliasMatch]);
    expect(result.matches).toHaveLength(1);
    expect(result.diagnostics).toMatchObject({
      candidate_team_pairs_found: 1,
      candidate_kickoff_matches: 1,
      matched_fixtures: 1,
    });
  });

  it("scores diagnostic name similarity without relaxing fixture acceptance", () => {
    expect(getHighlightlyDiagnosticTeamSimilarity("Crewe", "Crewe Alexandra")).toBe(0.5);
    expect(getHighlightlyDiagnosticTeamSimilarity("Ham-Kam", "HamKam")).toBe(1);
    expect(getHighlightlyDiagnosticTeamSimilarity("Salford City", "Real Madrid")).toBe(0);
  });

  it("matches the verified Kongsvinger and HamKam provider name variants", () => {
    const norwegianMatch = {
      external_id: "164821",
      kickoff_at: "2026-12-18T17:00:00.000Z",
      home_team: "Kongsvinger",
      away_team: "Ham-Kam",
    };
    const result = inspectHighlightlyMatches({
      data: [{
        id: 98774,
        date: "2026-12-18T17:00:00.000Z",
        homeTeam: { name: "Kongsvinger IL" },
        awayTeam: { name: "HamKam" },
        state: { description: "Finished", score: { current: "1 - 0" } },
      }],
    }, "2026-12-18", [norwegianMatch]);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      home_team: "Kongsvinger IL",
      away_team: "HamKam",
      home_score: 1,
      away_score: 0,
    });
  });

  it("deduplicates a provider event shared by different user accounts", () => {
    const multiTenantMatches = [
      { ...match, owner_id: "owner-a" },
      { ...match, owner_id: "owner-b" },
    ];
    const result = inspectHighlightlyMatches({
      data: [{
        id: 98773,
        date: "2026-12-17T19:00:00.000Z",
        homeTeam: { name: "Club Brugge" },
        awayTeam: { name: "KAA Gent" },
        state: { description: "Finished", score: { current: "2 - 1" } },
      }],
    }, "2026-12-17", multiTenantMatches);
    expect(result.matches).toHaveLength(1);
    expect(result.diagnostics).toMatchObject({
      candidate_team_pairs_found: 2,
      candidate_kickoff_matches: 2,
      candidate_ambiguous_matches: 0,
      matched_fixtures: 1,
    });
  });
});


describe("Highlightly coupon-date priority", () => {
  it("uses the oldest active coupon date in alternating priority slots", () => {
    const dates = ["2026-12-18", "2026-12-16", "2026-12-17"];
    const couponDates = ["2026-12-17"];

    expect(selectD1HighlightlyResultDate(dates, couponDates, 0)).toBe("2026-12-17");
    expect(selectD1HighlightlyResultDate(dates, couponDates, 1)).toBe("2026-12-16");
    expect(selectD1HighlightlyResultDate(dates, couponDates, 2)).toBe("2026-12-17");
    expect(selectD1HighlightlyResultDate(dates, couponDates, 3)).toBe("2026-12-18");
  });

  it("rotates oldest-first through coupon dates while retaining background coverage", () => {
    const dates = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"];
    const couponDates = ["2026-12-18", "2026-12-16"];

    expect(selectD1HighlightlyResultDate(dates, couponDates, 0)).toBe("2026-12-18");
    expect(selectD1HighlightlyResultDate(dates, couponDates, 1)).toBe("2026-12-17");
    expect(selectD1HighlightlyResultDate(dates, couponDates, 2)).toBe("2026-12-16");
    expect(selectD1HighlightlyResultDate(dates, couponDates, 3)).toBe("2026-12-19");
  });

  it("rotates available dates oldest-first when there are no eligible coupon dates", () => {
    const dates = ["2026-12-18", "2026-12-16", "2026-12-17"];
    expect(selectD1HighlightlyResultDate(dates, [], 0)).toBe("2026-12-16");
    expect(selectD1HighlightlyResultDate(dates, [], 1)).toBe("2026-12-17");
    expect(selectD1HighlightlyResultDate(dates, [], 2)).toBe("2026-12-18");
    expect(selectD1HighlightlyResultDate(dates, [], 3)).toBe("2026-12-16");
  });

  it("ignores duplicate, invalid and out-of-batch coupon dates and handles empty batches", () => {
    const dates = ["2026-12-17", "2026-12-17", "invalid"];
    const couponDates = ["2026-12-19", "invalid", "2026-12-17", "2026-12-17"];

    expect(selectD1HighlightlyResultDate(dates, couponDates, 0)).toBe("2026-12-17");
    expect(selectD1HighlightlyResultDate([], ["2026-12-17"], 0)).toBeNull();
  });
});

interface CursorImportState {
  last_id: string;
  imported_rows: number;
  expected_rows: number;
  status: string;
  updated_at: string;
}

class HighlightlyCursorStatement implements D1Statement {
  private values: (string | number | null)[] = [];

  constructor(
    readonly sql: string,
    private readonly rows: Map<string, CursorImportState>,
    private readonly failWrites = false,
  ) {}

  bind(...values: (string | number | null)[]): D1Statement {
    this.values = values;
    return this;
  }

  async first<T>(): Promise<T | null> {
    if (!this.sql.startsWith("SELECT last_id FROM moneyball_import_state")) return null;
    const row = this.rows.get(String(this.values[0] ?? ""));
    return (row ? { last_id: row.last_id } : null) as T | null;
  }

  async all<T>(): Promise<{ results: T[]; success: boolean }> {
    return { results: [], success: true };
  }

  async run(): Promise<D1Result> {
    if (this.failWrites) return { success: false, meta: { changes: 0 } };
    if (this.sql.startsWith("INSERT INTO moneyball_import_state")) {
      const [dataset, lastId, importedRows, expectedRows, updatedAt] = this.values;
      this.rows.set(String(dataset), {
        last_id: String(lastId),
        imported_rows: Number(importedRows),
        expected_rows: Number(expectedRows),
        status: "active",
        updated_at: String(updatedAt),
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (this.sql.startsWith("DELETE FROM moneyball_import_state")) {
      this.rows.delete(String(this.values[0] ?? ""));
      return { success: true, meta: { changes: 1 } };
    }
    throw new Error("Unexpected cursor SQL: " + this.sql);
  }
}

function createHighlightlyCursorDatabase(options: { failWrites?: boolean } = {}): {
  db: D1DatabaseBinding;
  rows: Map<string, CursorImportState>;
} {
  const rows = new Map<string, CursorImportState>();
  const db: D1DatabaseBinding = {
    prepare(sql) {
      return new HighlightlyCursorStatement(sql, rows, options.failWrites);
    },
    async batch() {
      return [];
    },
  };
  return { db, rows };
}

describe("Highlightly sanitized recent-run health history", () => {
  it("returns only pagination metadata and counters, never provider samples or raw errors", () => {
    const rows = summarizeD1HighlightlyRunHistory([{
      scheduled_at: "2026-12-21T22:45:26.000Z",
      completed_at: "2026-12-21T22:45:47.743Z",
      status: "partial",
      due_matches: 407,
      provider_dates_requested: 1,
      matched_fixtures: 26,
      verified_results_saved: 25,
      provider_errors: "[]",
      summary: JSON.stringify({
        provider_date_selected: "2026-12-19",
        provider_offset_start: 0,
        provider_next_offset: 200,
        provider_has_more_pages: true,
        provider_cursor_resumed: false,
        provider_quota_exhausted: false,
        provider_pages_fetched: 2,
        provider_matches_available: 439,
        provider_events_parsed_for_date: 200,
        cursor_date_matches_loaded: 0,
        provider_team_pair_samples: [{ home_team: "Private Sample", away_team: "Do Not Expose" }],
        d1_team_pair_samples: [{ home_team: "Private D1", away_team: "Do Not Expose" }],
        provider_errors: ["raw detail must not be included"],
        owner_id: "private-owner",
        coupon_id: "private-coupon",
        stake: 5,
      }),
    }]);
    expect(rows).toEqual([{
      scheduled_at: "2026-12-21T22:45:26.000Z",
      completed_at: "2026-12-21T22:45:47.743Z",
      status: "partial",
      due_matches: 407,
      provider_dates_requested: 1,
      provider_date_selected: "2026-12-19",
      provider_offset_start: 0,
      provider_next_offset: 200,
      provider_has_more_pages: true,
      provider_cursor_resumed: false,
      provider_quota_exhausted: false,
      provider_pages_fetched: 2,
      provider_matches_available: 439,
      provider_events_parsed_for_date: 200,
      cursor_date_matches_loaded: 0,
      matched_fixtures: 26,
      verified_results_saved: 25,
      provider_errors_count: 0,
    }]);
    expect(JSON.stringify(rows)).not.toContain("Private");
    expect(JSON.stringify(rows)).not.toContain("private-owner");
    expect(JSON.stringify(rows)).not.toContain("private-coupon");
    expect(JSON.stringify(rows)).not.toContain("raw detail");
  });

  it("preserves offset-200 resume and final offset-400 completion as separate auditable runs", () => {
    const rows = summarizeD1HighlightlyRunHistory([
      {
        scheduled_at: "2026-12-21T23:15:26.000Z",
        completed_at: "2026-12-21T23:15:44.000Z",
        status: "partial",
        due_matches: 407,
        provider_dates_requested: 1,
        matched_fixtures: 10,
        verified_results_saved: 9,
        provider_errors: "[]",
        summary: JSON.stringify({
          provider_date_selected: "2026-12-19",
          provider_offset_start: 200,
          provider_next_offset: 400,
          provider_has_more_pages: true,
          provider_cursor_resumed: true,
          provider_quota_exhausted: false,
          provider_pages_fetched: 2,
          provider_matches_available: 439,
          provider_events_parsed_for_date: 200,
          cursor_date_matches_loaded: 111,
        }),
      },
      {
        scheduled_at: "2026-12-21T23:45:26.000Z",
        completed_at: "2026-12-21T23:45:42.000Z",
        status: "success",
        due_matches: 407,
        provider_dates_requested: 1,
        matched_fixtures: 2,
        verified_results_saved: 2,
        provider_errors: "[]",
        summary: JSON.stringify({
          provider_date_selected: "2026-12-19",
          provider_offset_start: 400,
          provider_next_offset: null,
          provider_has_more_pages: false,
          provider_cursor_resumed: true,
          provider_quota_exhausted: false,
          provider_pages_fetched: 1,
          provider_matches_available: 439,
          provider_events_parsed_for_date: 39,
          cursor_date_matches_loaded: 111,
        }),
      },
    ]);
    expect(rows).toMatchObject([
      {
        provider_offset_start: 200,
        provider_next_offset: 400,
        provider_has_more_pages: true,
        provider_cursor_resumed: true,
        provider_pages_fetched: 2,
        provider_matches_available: 439,
        provider_events_parsed_for_date: 200,
      },
      {
        provider_offset_start: 400,
        provider_next_offset: null,
        provider_has_more_pages: false,
        provider_cursor_resumed: true,
        provider_pages_fetched: 1,
        provider_matches_available: 439,
        provider_events_parsed_for_date: 39,
      },
    ]);
  });

  it("reports only the number of stored provider errors", () => {
    const rows = summarizeD1HighlightlyRunHistory([{
      scheduled_at: "2026-12-21T23:15:26.000Z",
      completed_at: "2026-12-21T23:15:44.000Z",
      status: "partial",
      due_matches: 1,
      provider_dates_requested: 1,
      matched_fixtures: 0,
      verified_results_saved: 0,
      provider_errors: JSON.stringify(["provider error detail A", "provider error detail B"]),
      summary: JSON.stringify({ provider_offset_start: 200 }),
    }]);
    expect(rows[0]?.provider_errors_count).toBe(2);
    expect(JSON.stringify(rows)).not.toContain("provider error detail");
  });

  it("handles malformed summaries and missing optional pagination fields without throwing", () => {
    expect(summarizeD1HighlightlyRunHistory([{
      scheduled_at: null,
      completed_at: null,
      status: "blocked",
      due_matches: null,
      provider_dates_requested: null,
      matched_fixtures: null,
      verified_results_saved: null,
      provider_errors: "not-json",
      summary: "not-json",
    }])).toEqual([{
      scheduled_at: null,
      completed_at: null,
      status: "blocked",
      due_matches: 0,
      provider_dates_requested: 0,
      provider_date_selected: null,
      provider_offset_start: null,
      provider_next_offset: null,
      provider_has_more_pages: null,
      provider_cursor_resumed: null,
      provider_quota_exhausted: null,
      provider_pages_fetched: null,
      provider_matches_available: null,
      provider_events_parsed_for_date: null,
      cursor_date_matches_loaded: null,
      matched_fixtures: 0,
      verified_results_saved: 0,
      provider_errors_count: 0,
    }]);
  });

  it("supports an empty run history", () => {
    expect(summarizeD1HighlightlyRunHistory([])).toEqual([]);
  });
});

describe("Highlightly durable cursor health summary", () => {
  const now = new Date("2026-12-21T22:50:00.000Z");

  it("reports no cursor when the dataset row is absent", () => {
    expect(summarizeD1HighlightlyPaginationCursor(null, now)).toEqual({ status: "none" });
    expect(summarizeD1HighlightlyPaginationCursor("", now)).toEqual({ status: "none" });
  });

  it("exposes sanitized durable offset and remaining count without raw cursor content", () => {
    const raw = JSON.stringify({
      date: "2026-12-19",
      nextOffset: 200,
      totalCount: 439,
      updatedAt: "2026-12-21T22:45:47.743Z",
    });
    expect(summarizeD1HighlightlyPaginationCursor(raw, now)).toEqual({
      status: "valid",
      date: "2026-12-19",
      next_offset: 200,
      total_count: 439,
      remaining_count: 239,
      updated_at: "2026-12-21T22:45:47.743Z",
    });
  });

  it("preserves quota backoff metadata but rejects malformed or stale cursor values", () => {
    expect(summarizeD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-12-19",
      nextOffset: 200,
      totalCount: 439,
      updatedAt: "2026-12-21T22:45:00.000Z",
      notBefore: "2026-12-22T22:45:00.000Z",
    }), now)).toMatchObject({
      status: "valid",
      next_offset: 200,
      not_before: "2026-12-22T22:45:00.000Z",
    });
    expect(summarizeD1HighlightlyPaginationCursor("not-json", now)).toEqual({ status: "invalid" });
    expect(summarizeD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-12-19",
      nextOffset: 200,
      totalCount: 439,
      updatedAt: "2026-12-19T00:00:00.000Z",
    }), now)).toEqual({ status: "invalid" });
  });
});

describe("Highlightly pagination cursor D1 persistence", () => {
  const now = new Date("2026-12-21T22:00:00.000Z");
  const cursor = {
    date: "2026-12-20",
    nextOffset: 200,
    totalCount: 355,
    updatedAt: "2026-12-21T21:45:00.000Z",
  };

  it("persists and reads the exact date, offset and expected total for the next run", async () => {
    const { db, rows } = createHighlightlyCursorDatabase();
    await saveD1HighlightlyPaginationCursor(db, cursor);
    expect(rows.get(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET)).toMatchObject({
      last_id: JSON.stringify(cursor),
      imported_rows: 200,
      expected_rows: 355,
      status: "active",
    });
    await expect(readD1HighlightlyPaginationCursor(db, now)).resolves.toEqual(cursor);
  });

  it("removes a malformed or stale cursor before returning no resume state", async () => {
    const { db, rows } = createHighlightlyCursorDatabase();
    rows.set(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET, {
      last_id: "not-json",
      imported_rows: 200,
      expected_rows: 355,
      status: "active",
      updated_at: cursor.updatedAt,
    });
    await expect(readD1HighlightlyPaginationCursor(db, now)).resolves.toBeNull();
    expect(rows.has(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET)).toBe(false);
  });

  it("clears a completed date cursor without touching other import datasets", async () => {
    const { db, rows } = createHighlightlyCursorDatabase();
    rows.set(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET, {
      last_id: JSON.stringify(cursor),
      imported_rows: 200,
      expected_rows: 355,
      status: "active",
      updated_at: cursor.updatedAt,
    });
    rows.set("openfootball_archive_v1", {
      last_id: "preserve-me",
      imported_rows: 10,
      expected_rows: 10,
      status: "completed",
      updated_at: cursor.updatedAt,
    });
    await clearD1HighlightlyPaginationCursor(db);
    expect(rows.has(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET)).toBe(false);
    expect(rows.get("openfootball_archive_v1")?.last_id).toBe("preserve-me");
  });

  it("fails closed when the durable cursor cannot be written", async () => {
    const { db } = createHighlightlyCursorDatabase({ failWrites: true });
    await expect(saveD1HighlightlyPaginationCursor(db, cursor))
      .rejects.toThrow("HIGHLIGHTLY_PAGINATION_CURSOR_SAVE_FAILED");
  });
});

describe("Highlightly pagination cursor validation", () => {
  const now = new Date("2026-12-21T21:30:00.000Z");

  it("accepts a current aligned cursor and preserves its optional quota backoff", () => {
    const cursor = parseD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-12-20",
      nextOffset: 200,
      totalCount: 355,
      updatedAt: "2026-12-21T21:15:00.000Z",
      notBefore: "2026-12-22T21:15:00.000Z",
    }), now);
    expect(cursor).toMatchObject({
      date: "2026-12-20",
      nextOffset: 200,
      totalCount: 355,
      updatedAt: "2026-12-21T21:15:00.000Z",
      notBefore: "2026-12-22T21:15:00.000Z",
    });
  });

  it("rejects malformed, nonpositive, complete and stale cursors", () => {
    expect(parseD1HighlightlyPaginationCursor("not-json", now)).toBeNull();
    expect(parseD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-02-31", nextOffset: 200, totalCount: 355, updatedAt: "2026-12-21T21:15:00.000Z",
    }), now)).toBeNull();
    expect(parseD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-12-20", nextOffset: 0, totalCount: 355, updatedAt: "2026-12-21T21:15:00.000Z",
    }), now)).toBeNull();
    expect(parseD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-12-20", nextOffset: 355, totalCount: 355, updatedAt: "2026-12-21T21:15:00.000Z",
    }), now)).toBeNull();
    expect(parseD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-12-20", nextOffset: 200, totalCount: 355,
      updatedAt: "2026-12-21T21:15:00.000Z", notBefore: "not-a-date",
    }), now)).toBeNull();
    expect(parseD1HighlightlyPaginationCursor(JSON.stringify({
      date: "2026-12-20", nextOffset: 200, totalCount: 355, updatedAt: "2026-12-19T00:00:00.000Z",
    }), now)).toBeNull();
  });
});

describe("Highlightly match pagination", () => {
  function page(offset: number, totalCount: number, count: number) {
    return {
      data: Array.from({ length: count }, (_, index) => ({ id: offset + index + 1 })),
      pagination: { totalCount, offset, limit: 100 },
    };
  }

  it("fetches a 140-match date in two pages and accepts absent optional quota headers", async () => {
    const offsets: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      offsets.push(url.searchParams.get("offset") ?? "");
      const payload = offsets.length === 1 ? page(0, 140, 100) : page(100, 140, 40);
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await fetchHighlightly("2026-12-17", "test-key", fakeFetch);
    expect(offsets).toEqual(["0", "100"]);
    expect(result.pagesFetched).toBe(2);
    expect(result.totalCount).toBe(140);
    expect((result.matches as { data: unknown[] }).data).toHaveLength(140);
  });

  it("does not request the next page when the provider quota is exhausted", async () => {
    let calls = 0;
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify(page(0, 140, 100)), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-ratelimit-requests-remaining": "0",
        },
      });
    };

    const result = await fetchHighlightly("2026-12-17", "test-key", fakeFetch);
    expect(calls).toBe(1);
    expect(result.quotaExhausted).toBe(true);
    expect(result.nextOffset).toBe(100);
    expect((result.matches as { data: unknown[] }).data).toHaveLength(100);
  });

  it("returns a resumable cursor when the two-page budget cannot cover the full date", async () => {
    const offsets: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const offset = Number(url.searchParams.get("offset") ?? "0");
      offsets.push(String(offset));
      return new Response(JSON.stringify(page(offset, 355, 100)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await fetchHighlightly("2026-12-17", "test-key", fakeFetch);
    expect(offsets).toEqual(["0", "100"]);
    expect(result.pagesFetched).toBe(2);
    expect(result.totalCount).toBe(355);
    expect(result.startOffset).toBe(0);
    expect(result.nextOffset).toBe(200);
    expect(result.quotaExhausted).toBe(false);
    expect((result.matches as { data: unknown[] }).data).toHaveLength(200);
  });

  it("resumes a large date from offset 200 and fetches only the remaining page", async () => {
    const offsets: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const offset = Number(url.searchParams.get("offset") ?? "0");
      offsets.push(String(offset));
      const count = offset === 300 ? 55 : 100;
      return new Response(JSON.stringify(page(offset, 355, count)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await fetchHighlightly("2026-12-17", "test-key", fakeFetch, 200, 355);
    expect(offsets).toEqual(["200", "300"]);
    expect(result.pagesFetched).toBe(2);
    expect(result.totalCount).toBe(355);
    expect(result.startOffset).toBe(200);
    expect(result.nextOffset).toBeNull();
    expect((result.matches as { data: unknown[] }).data).toHaveLength(155);
  });

  it("preserves the first downloaded page if the provider daily quota is exhausted", async () => {
    let calls = 0;
    const fakeFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify(page(0, 355, 100)), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-ratelimit-requests-remaining": "0",
        },
      });
    };

    const result = await fetchHighlightly("2026-12-17", "test-key", fakeFetch);
    expect(calls).toBe(1);
    expect(result.quotaExhausted).toBe(true);
    expect(result.nextOffset).toBe(100);
    expect((result.matches as { data: unknown[] }).data).toHaveLength(100);
  });

  it("rejects incomplete pages before advancing the resumable offset", async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify(page(0, 355, 50)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await expect(fetchHighlightly("2026-12-17", "test-key", fakeFetch))
      .rejects.toThrow("HIGHLIGHTLY_PAGINATION_PAGE_INCOMPLETE");
  });

  it("rejects changed totals and mismatched page offsets", async () => {
    let calls = 0;
    const changedTotal: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify(
        calls === 1 ? page(0, 140, 100) : page(100, 141, 41),
      ), { status: 200 });
    };
    await expect(fetchHighlightly("2026-12-17", "test-key", changedTotal))
      .rejects.toThrow("HIGHLIGHTLY_PAGINATION_TOTAL_CHANGED");

    const wrongOffset: typeof fetch = async () =>
      new Response(JSON.stringify(page(50, 140, 90)), { status: 200 });
    await expect(fetchHighlightly("2026-12-17", "test-key", wrongOffset))
      .rejects.toThrow("Highlightly invalid pagination metadata");
  });
});
