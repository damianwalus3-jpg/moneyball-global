import { describe, expect, it } from "vitest";
import {
  matchTipsAuditRowsToGlobalTargets,
  parseTipsAuditPublicMarketCsv,
  type TipsAuditPublicMarketRow,
  type TipsAuditTarget,
} from "./tipsaudit-public-market-evidence";

const target = (id: string, kickoff: string, home = "Club North", away = "United B"): TipsAuditTarget => ({
  id,
  kickoff_at: kickoff,
  country: "Belgium",
  competition: "Pro League",
  home_team: home,
  away_team: away,
});

const source = (patch: Partial<TipsAuditPublicMarketRow> = {}): TipsAuditPublicMarketRow => ({
  id: "tips-1",
  kickoff_utc: "2026-10-10T18:45:00.000Z",
  league: "Pro League",
  country: "Belgium",
  home: "Club North",
  away: "United B",
  result: "1",
  record_hash: "0123456789abcdef",
  pin_open_home: 2.1,
  pin_open_draw: 3.2,
  pin_open_away: 3.8,
  teams_reversed_after_logging: false,
  ...patch,
});

describe("TipsAudit CC-BY public historical 1X2 source", () => {
  it("parses the explicit Pinnacle pin_open 1X2 columns and never uses stale pin_close columns", () => {
    const csv = [
      "id,kickoff_utc,league,country,home,away,result,void_reason,fair_prob_home,fair_prob_draw,fair_prob_away,pin_open_home,pin_open_draw,pin_open_away,pin_close_home,pin_close_draw,pin_close_away,record_hash,teams_reversed_after_logging",
      '77,2026-10-10T18:45:00Z,"Pro League",Belgium,"Club, North","United B",1,,0.5,0.3,0.2,2.1,3.2,3.8,1.9,3.3,4.0,0123456789abcdef,0',
    ].join("\n");
    const result = parseTipsAuditPublicMarketCsv(csv);
    expect(result.source_rows).toBe(1);
    expect(result.rejected_rows).toBe(0);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      home: "Club, North",
      pin_open_home: 2.1,
      pin_open_draw: 3.2,
      pin_open_away: 3.8,
      record_hash: "0123456789abcdef",
    });
  });

  it("rejects void rows, incomplete 1X2 sets, invalid hashes and reversed-team fixtures", () => {
    const csv = [
      "id,kickoff_utc,league,country,home,away,result,pin_open_home,pin_open_draw,pin_open_away,record_hash,teams_reversed_after_logging",
      "1,2026-10-10T18:45:00Z,Pro League,Belgium,Club North,United B,1,2.1,3.2,3.8,0123456789abcdef,0",
      "2,2026-10-10T18:45:00Z,Pro League,Belgium,Club North,United B,,2.1,3.2,3.8,0123456789abcdef,0",
      "3,2026-10-10T18:45:00Z,Pro League,Belgium,Club North,United B,1,2.1,,3.8,0123456789abcdef,0",
      "4,2026-10-10T18:45:00Z,Pro League,Belgium,Club North,United B,1,2.1,3.2,3.8,not-a-hash,0",
      "5,2026-10-10T18:45:00Z,Pro League,Belgium,Club North,United B,1,2.1,3.2,3.8,0123456789abcdef,1",
    ].join("\n");
    const result = parseTipsAuditPublicMarketCsv(csv);
    expect(result.rows).toHaveLength(1);
    expect(result.rejected_rows).toBe(4);
  });

  it("matches full ordered fixture identity and kickoff, not just the date", () => {
    const targets = [
      target("exact", "2026-10-10T18:46:00.000Z"),
      target("wrong-time", "2026-10-10T23:00:00.000Z"),
      target("wrong-teams", "2026-10-10T18:45:00.000Z", "Another Club", "United B"),
      { ...target("wrong-country", "2026-10-10T18:45:00.000Z"), country: "France" },
    ];
    const result = matchTipsAuditRowsToGlobalTargets([source()], targets);
    expect(result.exact_fixture_candidates).toBe(1);
    expect(result.accepted_unique_candidates).toBe(1);
    expect(result.candidates[0]).toMatchObject({
      target_id: "exact",
      source_id: "tips-1",
      split: "development",
      pin_open: [2.1, 3.2, 3.8],
    });
  });

  it("does not link reversed home/away sides or ambiguous multiple target fixtures", () => {
    const reversed = source({ home: "United B", away: "Club North" });
    const reverseResult = matchTipsAuditRowsToGlobalTargets([reversed], [
      target("fixture", "2026-10-10T18:45:00.000Z"),
    ]);
    expect(reverseResult.accepted_unique_candidates).toBe(0);

    const ambiguous = matchTipsAuditRowsToGlobalTargets([source()], [
      target("fixture-a", "2026-10-10T18:44:00.000Z"),
      target("fixture-b", "2026-10-10T18:46:00.000Z"),
    ]);
    expect(ambiguous.accepted_unique_candidates).toBe(0);
    expect(ambiguous.ambiguous_source_rows).toBe(1);
  });

  it("computes the chronological development/validation/holdout split deterministically", () => {
    const targets = Array.from({ length: 10 }, (_, index) =>
      target("fixture-" + index, new Date(Date.UTC(2026, 0, index + 1, 18, 45)).toISOString())
    );
    const rows = targets.map((item, index) => source({
      id: "tips-" + index,
      kickoff_utc: item.kickoff_at,
    }));
    const result = matchTipsAuditRowsToGlobalTargets(rows, targets);
    expect(result.development_candidates).toBe(6);
    expect(result.validation_candidates).toBe(2);
    expect(result.holdout_candidates).toBe(2);
  });
});
