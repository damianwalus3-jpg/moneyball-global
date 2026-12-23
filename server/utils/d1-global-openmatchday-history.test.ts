import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import { readD1GlobalOpenMatchdayHistory } from "./d1-global-openmatchday-history";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

describe("shared worldwide OpenMatchday history reader", () => {
  it("reads only matching senior fixtures from the exact domestic country and before target kickoff", async () => {
    let capturedSql = "";
    let capturedBindings: unknown[] = [];
    const fixtureRows = [
      { external_id:"us-1",kickoff_at:"2026-12-01T23:59:59.999Z",competition:"Major League Soccer",country:"United States",home_team:"Inter Miami",away_team:"Orlando City",home_score:2,away_score:1,home_expected_goals:1.9,away_expected_goals:0.8 },
      { external_id:"us-alias",kickoff_at:"2026-11-25T23:59:59.999Z",competition:"Major League Soccer",country:"USA",home_team:"Atlanta United",away_team:"Inter Miami",home_score:0,away_score:2 },
      { external_id:"ca-1",kickoff_at:"2026-11-20T23:59:59.999Z",competition:"Major League Soccer",country:"Canada",home_team:"Inter Miami",away_team:"Toronto FC",home_score:1,away_score:1 },
      { external_id:"us-future",kickoff_at:"2026-12-25T23:59:59.999Z",competition:"Major League Soccer",country:"United States",home_team:"Inter Miami",away_team:"Nashville SC",home_score:2,away_score:0 },
      { external_id:"us-other-team",kickoff_at:"2026-11-10T23:59:59.999Z",competition:"Major League Soccer",country:"United States",home_team:"LA Galaxy",away_team:"Seattle Sounders",home_score:2,away_score:0 },
    ];
    const db = {
      prepare(sql: string) {
        capturedSql = sql;
        return {
          bind(...values: unknown[]) {
            capturedBindings = values;
            return {
              async all<T>() { return { results: fixtureRows as T[], success: true }; },
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1GlobalOpenMatchdayHistory(db, [{
      country:"United States",
      competition:"Major League Soccer",
      home_team:"Inter Miami",
      away_team:"Nashville SC",
      kickoff_at:"2026-12-23T20:00:00.000Z",
    }]);

    expect(capturedSql).toContain("mb_global_openmatchday_fixtures");
    expect(capturedSql).toContain("lower(h.country)=lower(json_extract(target.value,'$.country'))");
    expect(capturedSql).toContain("h.kickoff_at>=?");
    expect(capturedSql).toContain("h.kickoff_at<?");
    expect(capturedBindings[0]).toBe("2025-01-01T00:00:00.000Z");
    const domesticEntries=JSON.parse(String(capturedBindings[2])) as Array<{country:string}>;
    expect(domesticEntries.some((entry)=>entry.country==="USA")).toBe(true);
    expect(result.fetched_rows).toBe(5);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      id:"GLOBAL_OPENMATCHDAY:us-1",
      country:"United States",
      competition:"Major League Soccer",
      home_score:2,
      away_score:1,
      source_type:"GLOBAL_OPENMATCHDAY_ARCHIVE",
      home_expected_goals:1.9,
      away_expected_goals:0.8,
    });
  });

  it("requires the exact approved continental competition for generic federation countries", async () => {
    let capturedBindings: unknown[] = [];
    const fixtureRows = [
      { external_id:"ucl-1",kickoff_at:"2026-12-01T23:59:59.999Z",competition:"UEFA Champions League",country:"UEFA",home_team:"Paris Saint-Germain",away_team:"Real Madrid",home_score:2,away_score:1 },
      { external_id:"ucl-2",kickoff_at:"2026-11-20T23:59:59.999Z",competition:"UEFA Champions League",country:"World",home_team:"Liverpool",away_team:"Paris Saint-Germain",home_score:1,away_score:1 },
      { external_id:"uel-1",kickoff_at:"2026-11-10T23:59:59.999Z",competition:"UEFA Europa League",country:"UEFA",home_team:"Paris Saint-Germain",away_team:"Roma",home_score:0,away_score:1 },
      { external_id:"wrong-country",kickoff_at:"2026-10-10T23:59:59.999Z",competition:"UEFA Champions League",country:"France",home_team:"Paris Saint-Germain",away_team:"Lille",home_score:3,away_score:0 },
    ];
    const db = {
      prepare() {
        return {
          bind(...values: unknown[]) {
            capturedBindings=values;
            return { async all<T>() { return { results: fixtureRows as T[], success:true }; } };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result=await readD1GlobalOpenMatchdayHistory(db,[{
      country:"World",
      competition:"UEFA Champions League",
      home_team:"Paris Saint-Germain",
      away_team:"Real Madrid",
      kickoff_at:"2026-12-23T20:00:00.000Z",
    }]);
    const searchEntries=JSON.parse(String(capturedBindings[2])) as Array<{scope:string;country:string;competition:string|null;term:string}>;
    expect(searchEntries.every(row=>row.scope==="generic_competition"&&row.competition==="UEFA Champions League")).toBe(true);
    expect(result.rows.map(row=>row.id)).toEqual(["GLOBAL_OPENMATCHDAY:ucl-1","GLOBAL_OPENMATCHDAY:ucl-2"]);
  });

  it("fails closed for generic-country domestic leagues and unknown competitions", async () => {
    const db = {
      prepare() {
        return {
          bind() {
            return { async all<T>() { return { results: [] as T[], success:true }; } };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result=await readD1GlobalOpenMatchdayHistory(db,[
      {country:"World",competition:"Premier League",home_team:"Arsenal",away_team:"Chelsea",kickoff_at:"2026-12-23T20:00:00.000Z"},
      {country:"World",competition:"Unknown Continental Cup",home_team:"Arsenal",away_team:"Chelsea",kickoff_at:"2026-12-23T20:00:00.000Z"},
    ]);
    expect(result.search_entries).toBe(0);
    expect(result.rows).toEqual([]);
  });
});
