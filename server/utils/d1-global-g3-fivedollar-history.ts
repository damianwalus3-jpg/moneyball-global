import { teamNamesMatch } from "./api-football-team-matching";

type Row = Record<string, unknown>;

export interface FiveDollarG3Target {
  id: string;
  owner_id: string;
  country: string;
  competition: string;
  home_team: string;
  away_team: string;
  kickoff_at: string;
}

export interface FiveDollarG3Fixture {
  id: string;
  kickoff_utc: string;
  status: string;
  home_team: string;
  away_team: string;
  league_id: string;
  league_name: string;
}

export interface FiveDollarOpeningQuote {
  fixtureId: string;
  bookmaker: "Bet365";
  marketId: "1x2";
  selection: "1" | "X" | "2";
  odds: number;
  priceTimestamp: string;
  raw: Row;
}

export interface FiveDollarTargetFixtureLink {
  targetId: string;
  fixture: FiveDollarG3Fixture;
}

export interface FiveDollarG3LinkDiagnostics {
  links: FiveDollarTargetFixtureLink[];
  ambiguousTargets: number;
  unmatchedTargets: number;
}

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

function object(value: unknown): Row | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Row
    : null;
}

function normalized(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function isFiveDollarEgyptPremierLeagueTarget(
  target: Pick<FiveDollarG3Target, "country" | "competition">,
): boolean {
  const country = normalized(target.country);
  const competition = normalized(target.competition);
  return country === "egypt" &&
    ["premier league", "egypt premier league"].includes(competition);
}

export function parseFiveDollarG3Fixtures(
  payload: unknown,
  expectedLeagueId: string,
): FiveDollarG3Fixture[] {
  const root = object(payload);
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(root?.["data"])
      ? root["data"] as unknown[]
      : [];
  return rows.map(object).filter((row): row is Row => row !== null).flatMap(row => {
    const league = object(row["league"]);
    const teams = object(row["teams"]);
    const home = object(teams?.["home"]);
    const away = object(teams?.["away"]);
    const id = String(row["id"] ?? "").trim();
    const leagueId = String(league?.["id"] ?? "").trim();
    const kickoff = String(row["kickoff_utc"] ?? "");
    if (!id || !leagueId || leagueId !== expectedLeagueId ||
        !home?.["name"] || !away?.["name"] ||
        !Number.isFinite(Date.parse(kickoff))) return [];
    return [{
      id,
      kickoff_utc: kickoff,
      status: String(row["status"] ?? "").trim().toLowerCase(),
      home_team: String(home["name"]),
      away_team: String(away["name"]),
      league_id: leagueId,
      league_name: String(league?.["name"] ?? ""),
    }];
  });
}

/**
 * Exact Egypt Premier League provider fixture matching. Team order and kickoff
 * must agree. Any target-to-many or fixture-to-many ambiguity is rejected.
 */
export function analyzeFiveDollarG3TargetLinks(
  targets: FiveDollarG3Target[],
  fixtures: FiveDollarG3Fixture[],
): FiveDollarG3LinkDiagnostics {
  const eligible = targets.filter(isFiveDollarEgyptPremierLeagueTarget);
  const candidates: FiveDollarTargetFixtureLink[] = [];
  for (const fixture of fixtures) {
    if (fixture.status !== "finished") continue;
    const providerKickoff = Date.parse(fixture.kickoff_utc);
    if (!Number.isFinite(providerKickoff)) continue;
    for (const target of eligible) {
      const targetKickoff = Date.parse(target.kickoff_at);
      if (!Number.isFinite(targetKickoff) ||
          Math.abs(targetKickoff - providerKickoff) > FOUR_HOURS_MS) continue;
      const ordered =
        teamNamesMatch(target.home_team, fixture.home_team) &&
        teamNamesMatch(target.away_team, fixture.away_team);
      const reverse =
        teamNamesMatch(target.home_team, fixture.away_team) &&
        teamNamesMatch(target.away_team, fixture.home_team);
      if (ordered && !reverse) candidates.push({ targetId: target.id, fixture });
    }
  }

  const byTarget = new Map<string, FiveDollarTargetFixtureLink[]>();
  const byFixture = new Map<string, FiveDollarTargetFixtureLink[]>();
  for (const candidate of candidates) {
    const targetsForFixture = byFixture.get(candidate.fixture.id) ?? [];
    targetsForFixture.push(candidate);
    byFixture.set(candidate.fixture.id, targetsForFixture);
    const fixturesForTarget = byTarget.get(candidate.targetId) ?? [];
    fixturesForTarget.push(candidate);
    byTarget.set(candidate.targetId, fixturesForTarget);
  }

  const links: FiveDollarTargetFixtureLink[] = [];
  let ambiguousTargets = 0;
  let unmatchedTargets = 0;
  for (const target of eligible) {
    const targetCandidates = byTarget.get(target.id) ?? [];
    if (!targetCandidates.length) {
      unmatchedTargets++;
      continue;
    }
    if (targetCandidates.length !== 1 ||
        (byFixture.get(targetCandidates[0]!.fixture.id)?.length ?? 0) !== 1) {
      ambiguousTargets++;
      continue;
    }
    links.push(targetCandidates[0]!);
  }
  return { links, ambiguousTargets, unmatchedTargets };
}

export function linkFiveDollarG3Targets(
  targets: FiveDollarG3Target[],
  fixtures: FiveDollarG3Fixture[],
): FiveDollarTargetFixtureLink[] {
  return analyzeFiveDollarG3TargetLinks(targets, fixtures).links;
}

export function parseFiveDollarOpening1X2(
  payload: unknown,
  fixtureId: string,
  kickoffAt: string,
): FiveDollarOpeningQuote[] {
  const root = object(payload);
  const data = object(root?.["data"]);
  const returnedFixtureId = String(data?.["fixture_id"] ?? root?.["fixture_id"] ?? "").trim();
  if (!root || returnedFixtureId !== fixtureId) return [];
  const bookmakers = Array.isArray(data?.["bookmakers"]) ? data["bookmakers"] as unknown[] : [];
  const bet365 = bookmakers.map(object).find(book => String(book?.["slug"] ?? "").toLowerCase() === "bet365");
  const odds = object(bet365?.["odds"]);
  const market = object(odds?.["1x2"]);
  const opening = object(market?.["opening"]);
  if (!opening) return [];

  const openedAt = String(opening["opened_at"] ?? "");
  const timestamp = Date.parse(openedAt);
  const kickoff = Date.parse(kickoffAt);
  // Bet365's true opening may precede kickoff by several weeks. Keep the
  // provider's original opened_at timestamp and reject only missing/invalid or
  // post-kickoff timestamps; an arbitrary 14-day cutoff drops valid history.
  if (!Number.isFinite(timestamp) || !Number.isFinite(kickoff) ||
      timestamp > kickoff) return [];

  const values: Array<{ selection: "1" | "X" | "2"; value: unknown }> = [
    { selection: "1", value: opening["home"] },
    { selection: "X", value: opening["draw"] },
    { selection: "2", value: opening["away"] },
  ];
  const quotes: FiveDollarOpeningQuote[] = [];
  for (const item of values) {
    const price = Number(item.value);
    if (!Number.isFinite(price) || price <= 1 || price > 1000) return [];
    quotes.push({
      fixtureId,
      bookmaker: "Bet365",
      marketId: "1x2",
      selection: item.selection,
      odds: price,
      priceTimestamp: new Date(timestamp).toISOString(),
      raw: {
        fixture_id: fixtureId,
        bookmaker: "bet365",
        market: "1x2",
        selection: item.selection,
        opening: item.value,
        opened_at: openedAt,
      },
    });
  }
  return quotes;
}
