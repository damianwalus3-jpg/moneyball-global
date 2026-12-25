import { describe, expect, it } from "vitest";
import type { G3ArchiveCsvQuote } from "./global-g3-archive-csv-import";
import { findUniqueTipsAuditTarget } from "./d1-global-g3-tipsaudit-import";

const target = {
  id: "owner-target-1",
  external_id: "api-fixture-1",
  source: "API-Football-Global-History",
  gender: "men",
  country: "Libya",
  competition: "Premier League",
  home_team: "Al Ahli Benghazi",
  away_team: "Darnes",
  kickoff_at: "2026-07-01T17:00:00.000Z",
  home_score: 2,
  away_score: 0,
};

const quote: G3ArchiveCsvQuote = {
  row_number: 42,
  source_match_id: "tipsaudit-row-101",
  source_match_date: "2026-07-01T17:00:00+00:00",
  source_match_day: "2026-07-01",
  country: "Libya",
  competition: "Libya Premier League",
  home_team: "Al Ahli Benghazi",
  away_team: "Darnes",
  provider: "TipsAudit CC-BY-4.0",
  bookmaker: "Pinnacle",
  price_timestamp: null,
  odds_1: 1.85,
  odds_x: 3.2,
  odds_2: 4.1,
  raw_row: { record_hash: "abcdef0123456789" },
};

describe("GLOBAL G3 TipsAudit strict archive linkage", () => {
  it("links only the unique ordered team pair in the same country, competition and kickoff window", () => {
    const result = findUniqueTipsAuditTarget(quote, [target]);
    expect(result).toEqual({ target, ambiguous: false });
  });

  it("does not link reversed teams or a different kickoff", () => {
    expect(findUniqueTipsAuditTarget({
      ...quote,
      home_team: quote.away_team,
      away_team: quote.home_team,
    }, [target])).toEqual({ target: null, ambiguous: false });

    expect(findUniqueTipsAuditTarget({
      ...quote,
      source_match_date: "2026-07-02T06:00:01.000Z",
    }, [target])).toEqual({ target: null, ambiguous: false });
  });

  it("rejects a country or competition mismatch including lower-tier name collisions", () => {
    expect(findUniqueTipsAuditTarget({ ...quote, country: "Egypt" }, [target]))
      .toEqual({ target: null, ambiguous: false });
    expect(findUniqueTipsAuditTarget({ ...quote, competition: "Cup" }, [target]))
      .toEqual({ target: null, ambiguous: false });
    expect(findUniqueTipsAuditTarget({ ...quote, competition: "Libya Premier League 2" }, [target]))
      .toEqual({ target: null, ambiguous: false });
  });

  it("rejects ambiguous duplicate target matches instead of choosing one", () => {
    const duplicate = { ...target, id: "owner-target-duplicate" };
    expect(findUniqueTipsAuditTarget(quote, [target, duplicate]))
      .toEqual({ target: null, ambiguous: true });
  });
});
