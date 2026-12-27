import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  latestTipsAuditSnapshotBeforeKickoff,
  matchTipsAuditRowsToGlobalTargets,
  parseTipsAuditManifestCsv,
  parseTipsAuditPublicMarketCsv,
  verifyTipsAuditPreKickoffSnapshot,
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
      target("wrong-time", "2026-10-11T01:00:00.000Z"),
      target("wrong-teams", "2026-10-10T18:45:00.000Z", "Another Club", "United B"),
      { ...target("wrong-country", "2026-10-10T18:45:00.000Z"), country: "France" },
    ];
    const result = matchTipsAuditRowsToGlobalTargets([source()], targets);
    expect(result.exact_fixture_candidates).toBe(1);
    expect(result.accepted_unique_candidates).toBe(1);
    expect(result.near_match_diagnostics).toMatchObject({
      source_rows_with_ordered_team_pair: 1,
      ordered_team_pair_candidates: 2,
      ordered_team_pair_within_six_hours: 1,
      exact_scope_ordered_team_candidates: 2,
      exact_scope_outside_six_hours: 1,
    });
    expect(result.candidates[0]).toMatchObject({
      target_id: "exact",
      source_id: "tips-1",
      split: "development",
      pin_open: [2.1, 3.2, 3.8],
    });
  });

  it("reports country/competition near-misses without relaxing exact fixture matching", () => {
    const aliasedCompetition = {
      ...target("alias", "2026-10-10T18:45:00.000Z"),
      competition: "Belgian Pro League",
    };
    const result = matchTipsAuditRowsToGlobalTargets([source()], [aliasedCompetition]);
    expect(result.exact_fixture_candidates).toBe(0);
    expect(result.accepted_unique_candidates).toBe(0);
    expect(result.near_match_diagnostics).toMatchObject({
      source_rows_with_ordered_team_pair: 1,
      ordered_team_pair_candidates: 1,
      ordered_team_pair_within_six_hours: 1,
      same_country_ordered_team_candidates: 1,
      same_competition_ordered_team_candidates: 0,
      exact_scope_ordered_team_candidates: 0,
      exact_scope_outside_six_hours: 0,
      scope_mismatch_samples: [{
        source_country: "Belgium",
        source_league: "Pro League",
        target_country: "Belgium",
        target_competition: "Belgian Pro League",
        matches: 1,
      }],
    });
  });

  it("does not link reversed home/away sides or ambiguous multiple target fixtures", () => {
    const reversed = source({ home: "United B", away: "Club North" });
    const reverseResult = matchTipsAuditRowsToGlobalTargets([reversed], [
      target("fixture", "2026-10-10T18:45:00.000Z"),
    ]);
    expect(reverseResult.accepted_unique_candidates).toBe(0);
    expect(reverseResult.near_match_diagnostics.reversed_team_pair_within_six_hours).toBe(1);

    const ambiguous = matchTipsAuditRowsToGlobalTargets([source()], [
      target("fixture-a", "2026-10-10T18:44:00.000Z"),
      target("fixture-b", "2026-10-10T18:46:00.000Z"),
    ]);
    expect(ambiguous.accepted_unique_candidates).toBe(0);
    expect(ambiguous.ambiguous_source_rows).toBe(1);
  });


  it("parses the immutable snapshot manifest and selects only a snapshot before kickoff", () => {
    const manifest = [
      "snapshot_utc,sha256,predictions,ots",
      "2026-10-10T05-40-01Z,0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef,100,data/track-2026-10-10T05-40-01Z.json.ots",
      "2026-10-11T05-40-01Z,1123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef,110,data/track-2026-10-11T05-40-01Z.json.ots",
    ].join("\n");
    const rows = parseTipsAuditManifestCsv(manifest);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.json_path).toBe("data/track-2026-10-10T05-40-01Z.json");
    expect(latestTipsAuditSnapshotBeforeKickoff(rows, "2026-10-10T18:45:00Z")?.snapshot_at)
      .toBe("2026-10-10T05:40:01Z");
    expect(latestTipsAuditSnapshotBeforeKickoff(rows, "2026-10-10T05:00:00Z")).toBeNull();
  });

  it("accepts a source hash only when the exact immutable JSON snapshot predates kickoff", async () => {
    const candidate = matchTipsAuditRowsToGlobalTargets(
      [source()],
      [target("exact", "2026-10-10T18:45:00.000Z")],
    ).candidates[0]!;
    const snapshotJson = JSON.stringify({
      generated_at: "2026-10-10T05:40:14+00:00",
      predictions: [{
        id: "tips-1",
        kickoff_utc: "2026-10-10T18:45:00.000Z",
        league: "Pro League",
        country: "Belgium",
        home: "Club North",
        away: "United B",
        hash: "0123456789abcdef",
        logged_at_utc: "2026-10-10T05:30:00Z",
        logged_before_kickoff: 1,
        pin_filled_at_utc: null,
        pin_open_home: 2.1,
        pin_open_draw: 3.2,
        pin_open_away: 3.8,
        teams_reversed_after_logging: 0,
      }],
    });
    const digest = createHash("sha256").update(snapshotJson).digest("hex");
    const verified = await verifyTipsAuditPreKickoffSnapshot({
      candidate,
      manifest: {
        snapshot_at: "2026-10-10T05:40:01Z",
        sha256: digest,
        predictions: 1,
        json_path: "data/track-2026-10-10T05-40-01Z.json",
        ots_path: "data/track-2026-10-10T05-40-01Z.json.ots",
      },
      snapshot_json: snapshotJson,
    });
    expect(verified).toMatchObject({
      verified: true,
      reason: "VERIFIED",
      snapshot_at: "2026-10-10T05:40:14+00:00",
      snapshot_sha256: digest,
      verified_prices: [2.1, 3.2, 3.8],
      price_timestamp: "2026-10-10T05:30:00.000Z",
    });
  });

  it("rejects snapshots after kickoff, changed prices, reversed sides and late-filled prices", async () => {
    const candidate = matchTipsAuditRowsToGlobalTargets(
      [source()],
      [target("exact", "2026-10-10T18:45:00.000Z")],
    ).candidates[0]!;
    const make = async (patch: Record<string, unknown> = {}, generatedAt = "2026-10-10T05:40:14Z") => {
      const snapshotJson = JSON.stringify({
        generated_at: generatedAt,
        predictions: [{
          id: "tips-1",
          kickoff_utc: candidate.source_kickoff_at,
          league: candidate.league,
          country: candidate.country,
          home: candidate.home,
          away: candidate.away,
          hash: candidate.record_hash,
          logged_at_utc: "2026-10-10T05:30:00Z",
          logged_before_kickoff: 1,
          pin_filled_at_utc: null,
          pin_open_home: 2.1,
          pin_open_draw: 3.2,
          pin_open_away: 3.8,
          teams_reversed_after_logging: 0,
          ...patch,
        }],
      });
      return verifyTipsAuditPreKickoffSnapshot({
        candidate,
        manifest: {
          snapshot_at: generatedAt,
          sha256: createHash("sha256").update(snapshotJson).digest("hex"),
          predictions: 1,
          json_path: "data/track.json",
          ots_path: "data/track.json.ots",
        },
        snapshot_json: snapshotJson,
      });
    };
    expect((await make({}, "2026-10-11T05:40:14Z")).reason).toBe("SNAPSHOT_NOT_PRE_KICKOFF");
    expect((await make({ hash: "ffffffffffffffff" })).reason).toBe("SNAPSHOT_RECORD_HASH_MISMATCH");
    expect((await make({ teams_reversed_after_logging: 1 })).reason).toBe("SNAPSHOT_TEAMS_REVERSED");
    expect((await make({ pin_filled_at_utc: "2026-10-10T19:00:00Z" })).reason)
      .toBe("SNAPSHOT_PRICE_FILLED_AFTER_KICKOFF");
    expect((await make({ pin_open_home: 2.2 })).reason)
      .toBe("SNAPSHOT_PRICE_MISMATCH");
    expect((await make({ logged_at_utc: "2026-10-10T06:00:00Z" })).reason)
      .toBe("SNAPSHOT_PRICE_TIMESTAMP_INVALID");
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
