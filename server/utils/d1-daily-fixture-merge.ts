import { findMatchingTeamFixtureInScope } from "./api-football-team-matching";

export interface DailyEuropeanFixture {
  external_id: string;
  source: string;
  competition: string | null;
  country: string;
  gender: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  kickoff_date: string;
  status: string;
}

export interface SupplementalFixtureMergeResult<T extends DailyEuropeanFixture> {
  fixtures: T[];
  supplemental_received: number;
  supplemental_added: number;
  supplemental_duplicates: number;
}

/**
 * Keeps the API-Football feed authoritative while adding non-duplicate
 * European domestic fixtures observed by the independent FootyNomad feed.
 *
 * Cross-provider duplicate detection is deliberately conservative: the
 * country and competition must match exactly after normalization, team order
 * must match, and kickoff times must be within four hours. Ambiguous fixtures
 * are retained as separate records rather than risking a false merge.
 */
export function mergeSupplementalDailyFixtures<T extends DailyEuropeanFixture>(
  primary: T[],
  supplemental: T[],
): SupplementalFixtureMergeResult<T> {
  const fixtures = [...primary];
  const seenExternalIds = new Set(
    fixtures.map((fixture) => String(fixture.source) + ":" + String(fixture.external_id)),
  );
  let supplemental_added = 0;
  let supplemental_duplicates = 0;

  for (const candidate of supplemental) {
    const externalKey = String(candidate.source) + ":" + String(candidate.external_id);
    if (!candidate.external_id || seenExternalIds.has(externalKey)) {
      supplemental_duplicates += 1;
      continue;
    }

    const duplicate = findMatchingTeamFixtureInScope(
      candidate.home_team,
      candidate.away_team,
      Date.parse(candidate.kickoff_at),
      candidate.country,
      candidate.competition,
      fixtures,
      4 * 60 * 60 * 1000,
    );
    if (duplicate) {
      seenExternalIds.add(externalKey);
      supplemental_duplicates += 1;
      continue;
    }

    fixtures.push(candidate);
    seenExternalIds.add(externalKey);
    supplemental_added += 1;
  }

  fixtures.sort((left, right) =>
    left.kickoff_at.localeCompare(right.kickoff_at) ||
    left.source.localeCompare(right.source) ||
    left.external_id.localeCompare(right.external_id)
  );

  return {
    fixtures,
    supplemental_received: supplemental.length,
    supplemental_added,
    supplemental_duplicates,
  };
}
