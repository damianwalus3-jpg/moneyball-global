import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
import { fetchEligibleD1Matches, fetchD1PredictionsForMatches, latestEligibleD1Predictions, getD1MatchDay, isD1CouponCandidate, isMatchUpcoming, normalizeD1SelectedPick } from "../../../utils/d1-dashboard";

function brusselsDay(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const nowMs = Date.now();
    const today = brusselsDay();
    const matches = (await fetchEligibleD1Matches(db, user.id))
      .filter((match) => getD1MatchDay(match) === today && isMatchUpcoming(match, nowMs));
    const matchById = new Map(matches.map((match) => [match.id, match]));
    const predictions = latestEligibleD1Predictions(
      await fetchD1PredictionsForMatches([db, a, b], user.id, matches.map((match) => match.id)),
    );
    const selected = predictions.filter((prediction) =>
      isD1CouponCandidate(prediction, matchById.get(prediction.match_id), nowMs),
    );
    const matchIds = [...new Set(selected.map((prediction) => prediction.match_id))];
    const verifiedResults = new Map<string, { home_score: number | null; away_score: number | null }>();
    for (let offset = 0; offset < matchIds.length; offset += 80) {
      const chunk = matchIds.slice(offset, offset + 80);
      if (!chunk.length) continue;
      const placeholders = chunk.map(() => "?").join(",");
      const result = await db.prepare(
        "SELECT match_id, home_score, away_score FROM match_results WHERE owner_id = ? AND verified = 1 AND match_id IN (" + placeholders + ")",
      ).bind(user.id, ...chunk).all<{ match_id: string; home_score: number | null; away_score: number | null }>();
      for (const row of result.results ?? []) verifiedResults.set(row.match_id, {
        home_score: row.home_score == null ? null : Number(row.home_score),
        away_score: row.away_score == null ? null : Number(row.away_score),
      });
    }
    const picks = selected
      .map((prediction) => {
        const match = matchById.get(prediction.match_id);
        return match ? normalizeD1SelectedPick(prediction, match, verifiedResults.get(match.id)) : null;
      })
      .filter((pick): pick is NonNullable<typeof pick> => pick !== null)
      .sort((left, right) =>
        String(left.kickoff_at ?? left.kickoff_date ?? "").localeCompare(String(right.kickoff_at ?? right.kickoff_date ?? "")) ||
        left.market.localeCompare(right.market) ||
        left.selection.localeCompare(right.selection),
      )
      .slice(0, 100);
    return jsonResponse({ ok: true, day: today, picks });
  } catch (error) {
    console.error("[d1-dashboard-selected-picks] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "DASHBOARD_SELECTED_PICKS_QUERY_FAILED" }, 503);
  }
});
