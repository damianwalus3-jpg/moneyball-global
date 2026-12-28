import { describe, expect, it } from "vitest";
import { buildD1ScanExistingFixturesQuery } from "./d1-scan-fixture-query";

describe("daily scan existing-fixture query budget", () => {
  it("limits EUROPA reads to the selected Brussels date using the two date indexes", () => {
    const query = buildD1ScanExistingFixturesQuery("owner-1", "2026-12-29", "europe");

    expect(query.bindings).toEqual(["owner-1", "2026-12-29", "owner-1", "2026-12-29"]);
    expect(query.sql.match(/UNION/g)).toHaveLength(1);
    expect(query.sql).toContain("owner_id=? AND kickoff_date=?");
    expect(query.sql).toContain("owner_id=? AND substr(kickoff_at,1,10)=?");
    expect(query.sql).not.toContain("source='API-Football'");
    expect(query.sql).not.toContain("BETWEEN");
  });

  it("keeps GLOBAL's multi-day scan window bounded in all three indexed branches", () => {
    const query = buildD1ScanExistingFixturesQuery(
      "owner-1",
      "2026-12-29",
      "global",
      "2027-01-04",
    );

    expect(query.bindings).toEqual([
      "owner-1", "2026-12-29", "2027-01-04",
      "owner-1", "2026-12-29", "2027-01-04",
      "owner-1", "2026-12-29", "2027-01-04",
    ]);
    expect(query.sql.match(/UNION/g)).toHaveLength(2);
    expect(query.sql).toContain("source='API-Football' AND kickoff_date BETWEEN ? AND ?");
  });
});
