export type D1DailyScanScope = "europe" | "global";

export interface D1ScanExistingFixturesQuery {
  sql: string;
  bindings: Array<string>;
}

/**
 * Read only existing fixtures inside the scan window.
 *
 * EUROPA needs only the owner/date and owner/kickoff-day index branches.
 * A third unbounded owner/source branch would load the entire API-Football
 * history on every daily scan, even though the mapper discards other dates.
 * GLOBAL retains its separate bounded source branch for its multi-day window.
 */
export function buildD1ScanExistingFixturesQuery(
  ownerId: string,
  day: string,
  scope: D1DailyScanScope,
  windowEndDay = day,
): D1ScanExistingFixturesQuery {
  const columns =
    "id,scan_run_id,external_id,source,competition,league,country,gender,home_team,away_team,kickoff_at,kickoff_date,status";
  if (scope === "global") {
    return {
      sql:
        "SELECT " + columns + " FROM matches WHERE owner_id=? AND kickoff_date BETWEEN ? AND ? " +
        "UNION " +
        "SELECT " + columns + " FROM matches WHERE owner_id=? AND substr(kickoff_at,1,10) BETWEEN ? AND ? " +
        "UNION " +
        "SELECT " + columns + " FROM matches WHERE owner_id=? AND source='API-Football' AND kickoff_date BETWEEN ? AND ?",
      bindings: [
        ownerId, day, windowEndDay,
        ownerId, day, windowEndDay,
        ownerId, day, windowEndDay,
      ],
    };
  }
  return {
    sql:
      "SELECT " + columns + " FROM matches WHERE owner_id=? AND kickoff_date=? " +
      "UNION " +
      "SELECT " + columns + " FROM matches WHERE owner_id=? AND substr(kickoff_at,1,10)=?",
    bindings: [ownerId, day, ownerId, day],
  };
}
