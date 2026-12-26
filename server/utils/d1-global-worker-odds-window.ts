import { isUpcomingPreMatchFixture } from "./api-football-team-matching";

export const GLOBAL_WORKER_ODDS_MAX_PAGES_PER_SCAN = 12;

export interface GlobalWorkerOddsFixture {
  kickoff_date: string;
  kickoff_at: string;
  status: string;
}

/** Group only future, pre-match GLOBAL fixtures by their Brussels calendar date. */
export function groupUpcomingGlobalOddsFixtures<T extends GlobalWorkerOddsFixture>(
  matches: readonly T[],
  windowStart: string,
  windowEndInclusive: string,
): Array<{ date: string; matches: T[] }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(windowStart) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(windowEndInclusive) ||
      windowEndInclusive < windowStart) return [];

  const groups = new Map<string, T[]>();
  for (const match of matches) {
    if (!isUpcomingPreMatchFixture(match.status, match.kickoff_at)) continue;
    const date = String(match.kickoff_date ?? "").slice(0, 10);
    const parts = date.split("-");
    if (parts.length !== 3 ||
        parts.some((part, index) =>
          part.length !== (index === 0 ? 4 : 2) ||
          ![...part].every(character => character >= "0" && character <= "9")
        ) ||
        date < windowStart || date > windowEndInclusive) continue;
    const rows = groups.get(date) ?? [];
    rows.push(match);
    groups.set(date, rows);
  }

  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, rows]) => ({ date, matches: rows }));
}
