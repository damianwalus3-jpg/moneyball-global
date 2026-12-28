export interface CouponOddsObservation {
  observation_id: string;
  source_quote_id: string;
  match_id: string;
  kickoff_at: string | null;
  home_team: string | null;
  away_team: string | null;
  competition: string | null;
  provider: string;
  bookmaker: string;
  odds: number;
  phase: string;
  suspended: number | boolean;
  mapped_market: string;
  mapped_selection: string;
  price_timestamp: string | null;
  provider_polled_at: string;
  captured_at: string;
  record_kind: "BASELINE_CACHE" | "LIVE_OBSERVATION";
}

export interface CouponOddsMovementAudit {
  match_id: string;
  fixture_label: string;
  competition: string | null;
  provider: string;
  bookmaker: string;
  market: string;
  selection: string;
  observations: number;
  opening_odds: number;
  latest_odds: number;
  movement_percent: number;
  movement_direction: "UP" | "DOWN" | "UNCHANGED";
  opening_captured_at: string;
  latest_captured_at: string;
  clv_percent: number | null;
  clv_status: "QUALIFIED" | "NOT_NEAR_KICKOFF" | "INSUFFICIENT_OBSERVATIONS" | "NO_KICKOFF";
}

function finiteOdds(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 1 ? parsed : null;
}

/**
 * Movement is computed only from append-only live observations (never from the
 * one-time legacy cache baseline). CLV is shown only when the latest confirmed
 * snapshot is within six hours of kickoff and before the match starts.
 */
export function buildCouponOddsMovementAudit(
  rows: readonly CouponOddsObservation[],
): CouponOddsMovementAudit[] {
  const groups = new Map<string, CouponOddsObservation[]>();
  for (const row of rows) {
    if (row.record_kind !== "LIVE_OBSERVATION" ||
        String(row.phase ?? "").toLowerCase() !== "prematch" ||
        row.suspended === true || Number(row.suspended) === 1) continue;
    const odds = finiteOdds(row.odds);
    const capturedAt = Date.parse(String(row.captured_at ?? ""));
    if (odds == null || !Number.isFinite(capturedAt)) continue;
    const kickoff = row.kickoff_at ? Date.parse(row.kickoff_at) : NaN;
    if (Number.isFinite(kickoff) && capturedAt > kickoff) continue;
    const key = [
      row.match_id,
      String(row.provider ?? "").trim().toUpperCase(),
      String(row.bookmaker ?? "").trim().toUpperCase(),
      String(row.mapped_market ?? "").trim().toUpperCase(),
      String(row.mapped_selection ?? "").trim().toUpperCase(),
    ].join("|");
    const values = groups.get(key) ?? [];
    values.push(row);
    groups.set(key, values);
  }

  const output: CouponOddsMovementAudit[] = [];
  for (const values of groups.values()) {
    const ordered = [...values].sort((a, b) =>
      Date.parse(a.captured_at) - Date.parse(b.captured_at) ||
      String(a.observation_id).localeCompare(String(b.observation_id))
    );
    if (ordered.length < 2) continue;
    const first = ordered[0]!;
    const last = ordered[ordered.length - 1]!;
    const openingOdds = finiteOdds(first.odds);
    const latestOdds = finiteOdds(last.odds);
    if (openingOdds == null || latestOdds == null) continue;
    const movement = (latestOdds / openingOdds - 1) * 100;
    const kickoffMs = last.kickoff_at ? Date.parse(last.kickoff_at) : NaN;
    const latestMs = Date.parse(last.captured_at);
    let clv: number | null = null;
    let clvStatus: CouponOddsMovementAudit["clv_status"] = "NO_KICKOFF";
    if (ordered.length < 2) {
      clvStatus = "INSUFFICIENT_OBSERVATIONS";
    } else if (Number.isFinite(kickoffMs)) {
      if (latestMs <= kickoffMs && kickoffMs - latestMs <= 6 * 60 * 60_000) {
        clv = (openingOdds / latestOdds - 1) * 100;
        clvStatus = "QUALIFIED";
      } else {
        clvStatus = "NOT_NEAR_KICKOFF";
      }
    }
    output.push({
      match_id: last.match_id,
      fixture_label: [last.home_team, last.away_team].filter(Boolean).join(" – ") || last.match_id,
      competition: last.competition ?? null,
      provider: last.provider,
      bookmaker: last.bookmaker,
      market: last.mapped_market,
      selection: last.mapped_selection,
      observations: ordered.length,
      opening_odds: openingOdds,
      latest_odds: latestOdds,
      movement_percent: movement,
      movement_direction: movement > 0.0001 ? "UP" : movement < -0.0001 ? "DOWN" : "UNCHANGED",
      opening_captured_at: first.captured_at,
      latest_captured_at: last.captured_at,
      clv_percent: clv,
      clv_status: clvStatus,
    });
  }

  return output.sort((a, b) =>
    Math.abs(b.movement_percent) - Math.abs(a.movement_percent) ||
    Date.parse(b.latest_captured_at) - Date.parse(a.latest_captured_at)
  );
}
