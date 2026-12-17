export interface D1ResultsCursor {
  kickoff_at: string;
  id: string;
}

export interface D1ResultsPageRow {
  match: Record<string, unknown>;
  result: Record<string, unknown> | null;
  picks: Record<string, unknown>[];
}

export interface D1ResultsPage {
  rows: D1ResultsPageRow[];
  has_more: boolean;
  next_cursor: D1ResultsCursor | null;
  matches_count: number;
  picks_count: number;
  selected_picks: number;
  verified: number;
  needs_result: number;
}

function isActiveModelPick(row: Record<string, unknown>): boolean {
  const version = String(row["model_version"] ?? "");
  return version === "MONEYBALL GLOBAL 3.8" || version.startsWith("MANUAL");
}

function containsSearch(match: Record<string, unknown>, search: string): boolean {
  if (!search) return true;
  const haystack = [
    match["home_team"], match["away_team"], match["competition"], match["league"],
  ].map((value) => String(value ?? "")).join(" ").toLocaleLowerCase();
  return haystack.includes(search.toLocaleLowerCase());
}

function compareNewest(
  left: { kickoff_at: string; id: string },
  right: { kickoff_at: string; id: string },
): number {
  return Date.parse(right.kickoff_at) - Date.parse(left.kickoff_at) || right.id.localeCompare(left.id);
}

/**
 * Builds the same rolling results view as moneyball_results_page, combining the
 * operational DB and both prediction shards. Inputs are already owner-scoped.
 */
export function buildD1ResultsPage(args: {
  matches: Record<string, unknown>[];
  predictions: Record<string, unknown>[];
  results: Record<string, unknown>[];
  filter: "all" | "final" | "rejected" | "jackpot";
  search: string;
  cursor: D1ResultsCursor | null;
  now?: Date;
  pageSize?: number;
}): D1ResultsPage {
  const now = args.now ?? new Date();
  const from = now.getTime() - 72 * 60 * 60 * 1000;
  const to = now.getTime() + 24 * 60 * 60 * 1000;
  const pageSize = Math.max(1, Math.min(50, Math.trunc(args.pageSize ?? 30)));
  const search = args.search.trim();

  const activePredictions = new Map<string, Record<string, unknown>>();
  for (const prediction of args.predictions) {
    if (!isActiveModelPick(prediction)) continue;
    const id = String(prediction["id"] ?? "");
    const matchId = String(prediction["match_id"] ?? "");
    if (id && matchId) activePredictions.set(id, prediction);
  }

  const predictionsByMatch = new Map<string, Record<string, unknown>[]>();
  for (const prediction of activePredictions.values()) {
    const matchId = String(prediction["match_id"]);
    const rows = predictionsByMatch.get(matchId) ?? [];
    rows.push(prediction);
    predictionsByMatch.set(matchId, rows);
  }

  const scoped = args.matches.flatMap((match) => {
    const id = String(match["id"] ?? "");
    const kickoff = typeof match["kickoff_at"] === "string" ? match["kickoff_at"] : "";
    const kickoffMs = Date.parse(kickoff);
    if (!id || !Number.isFinite(kickoffMs) || kickoffMs < from || kickoffMs > to) return [];
    if (!containsSearch(match, search)) return [];
    const picks = predictionsByMatch.get(id) ?? [];
    if (!picks.length) return [];
    const hasFinal = picks.some((pick) => pick["verdict"] === "WYBRANY");
    const hasRejected = picks.some((pick) => pick["verdict"] === "ODRZUCONY");
    const hasJackpot = picks.some((pick) => String(pick["group_name"] ?? "").toLocaleLowerCase().includes("jackpot"));
    if (args.filter === "final" && !hasFinal) return [];
    if (args.filter === "rejected" && !hasRejected) return [];
    if (args.filter === "jackpot" && !hasJackpot) return [];
    return [{ match, picks }];
  }).sort((left, right) => compareNewest(
    { kickoff_at: String(left.match["kickoff_at"]), id: String(left.match["id"]) },
    { kickoff_at: String(right.match["kickoff_at"]), id: String(right.match["id"]) },
  ));

  const verifiedMatchIds = new Set(
    args.results.filter((result) => result["verified"] === 1 || result["verified"] === true)
      .map((result) => String(result["match_id"])),
  );
  const scopedMatchIds = new Set(scoped.map(({ match }) => String(match["id"])));
  const pageMatches = scoped.filter(({ match }) => {
    if (!args.cursor) return true;
    const kickoff = String(match["kickoff_at"] ?? "");
    const id = String(match["id"] ?? "");
    const kickoffTime = Date.parse(kickoff);
    const cursorTime = Date.parse(args.cursor.kickoff_at);
    return kickoffTime < cursorTime || (kickoffTime === cursorTime && id < args.cursor.id);
  });
  const selected = pageMatches.slice(0, pageSize);
  const hasMore = pageMatches.length > pageSize;
  const last = selected[selected.length - 1];

  const rows = selected.map(({ match, picks }) => {
    const id = String(match["id"]);
    const matchResults = args.results.filter((result) => String(result["match_id"]) === id)
      .sort((left, right) =>
        Number(right["verified"] === 1 || right["verified"] === true) -
          Number(left["verified"] === 1 || left["verified"] === true) ||
        String(right["created_at"] ?? "").localeCompare(String(left["created_at"] ?? "")),
      );
    const sortedPicks = [...picks].sort((left, right) =>
      String(right["created_at"] ?? "").localeCompare(String(left["created_at"] ?? "")) ||
      String(right["id"] ?? "").localeCompare(String(left["id"] ?? "")),
    );
    return { match, result: matchResults[0] ?? null, picks: sortedPicks };
  });

  const allPicks = scoped.flatMap(({ picks }) => picks);
  return {
    rows,
    has_more: hasMore,
    next_cursor: hasMore && last
      ? { kickoff_at: String(last.match["kickoff_at"]), id: String(last.match["id"]) }
      : null,
    matches_count: scopedMatchIds.size,
    picks_count: allPicks.length,
    selected_picks: allPicks.filter((pick) => pick["verdict"] === "WYBRANY").length,
    verified: [...scopedMatchIds].filter((id) => verifiedMatchIds.has(id)).length,
    needs_result: scoped.filter(({ match }) =>
      String(match["status"] ?? "").toLowerCase() === "finished" &&
      !verifiedMatchIds.has(String(match["id"])),
    ).length,
  };
}
