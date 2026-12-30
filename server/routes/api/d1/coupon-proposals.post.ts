import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../utils/d1-auth";
import {
  hasSufficientPredictionEvidence,
  isActiveCouponGenerationModelVersion,
  isCouponCandidateForFreshQuote,
  isEligibleEuropeanMatch,
  isValidPick,
} from "../../../../src/lib/domain";
import { hasMinimumEuropeanTeamHistory } from "../../../../src/lib/european-history-policy";
import { calibrateCouponLegProbability } from "../../../../src/lib/coupon-market-calibration";
import { loadD1CouponMarketCalibrationProfiles } from "../../../utils/d1-coupon-market-calibration";
import { brusselsDayKey, addCalendarDaysToDayKey } from "../../../../src/lib/time";
import { selectEuropeanModelTrackingPredictionIds } from "../../../../src/lib/coupon-proposal-policy";
import type { Match, Prediction } from "../../../../src/lib/types";

type ProposalType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";
type ProposalTrackingMode = "WAITING_FOR_ODDS" | "MODEL_TRACKING";
interface ProposalInput {
  proposal_type: ProposalType;
  prediction_ids: string[];
}
interface StoredCandidate {
  prediction: Prediction;
  match: Match;
  rawProbability: number;
  calibratedProbability: number;
  homeHistoryMatches: number;
  awayHistoryMatches: number;
  modelCoveragePercent: number;
}

const TYPE_LEG_COUNT: Record<ProposalType, number> = {
  MAIN: 1,
  MEGA: 3,
  JACKPOT: 3,
  TADZIA: 3,
};

function parseCoverage(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function isGlobalPrediction(prediction: Prediction): boolean {
  const coverage = prediction.data_coverage ?? {};
  return prediction.model_version.toUpperCase().includes("GLOBAL_BETA") &&
    (coverage["global_analysis_only"] === true ||
      String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true") &&
    String(coverage["fixture_scope"] ?? "").toLowerCase() === "global";
}

function finiteNumber(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || value === "" || !Number.isFinite(parsed) ? null : parsed;
}

function safeProposalType(value: unknown): ProposalType | null {
  const normalized = String(value ?? "").trim().toUpperCase();
  return ["MAIN", "MEGA", "JACKPOT", "TADZIA"].includes(normalized)
    ? normalized as ProposalType
    : null;
}

function safeTrackingMode(value: unknown): ProposalTrackingMode | null {
  const normalized = String(value ?? "WAITING_FOR_ODDS").trim().toUpperCase();
  return normalized === "WAITING_FOR_ODDS" || normalized === "MODEL_TRACKING"
    ? normalized
    : null;
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const body = await parseJson<Record<string, unknown>>(request);
    if (!body) return jsonResponse({ ok: false, error: "INVALID_JSON_BODY" }, 400);

    const today = brusselsDayKey(new Date());
    const tomorrow = addCalendarDaysToDayKey(today, 1);
    const targetDate = String(body["target_date"] ?? today);
    if (targetDate !== today && targetDate !== tomorrow) {
      return jsonResponse({ ok: false, error: "PROPOSAL_TARGET_DATE_OUT_OF_RANGE" }, 400);
    }
    const trackingMode = safeTrackingMode(body["tracking_mode"]);
    if (!trackingMode) return jsonResponse({ ok: false, error: "INVALID_PROPOSAL_TRACKING_MODE" }, 400);

    const rawGroups = Array.isArray(body["proposals"]) ? body["proposals"] : [];
    if (!rawGroups.length || rawGroups.length > 8) {
      return jsonResponse({ ok: false, error: "INVALID_PROPOSAL_GROUP_COUNT" }, 400);
    }

    const groups: ProposalInput[] = [];
    const allPredictionIds = new Set<string>();
    for (const rawGroup of rawGroups) {
      if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) {
        return jsonResponse({ ok: false, error: "INVALID_PROPOSAL_GROUP" }, 400);
      }
      const row = rawGroup as Record<string, unknown>;
      const proposalType = safeProposalType(row["proposal_type"]);
      const predictionIds = Array.isArray(row["prediction_ids"])
        ? row["prediction_ids"].map(value => String(value ?? "").trim())
        : [];
      if (!proposalType || predictionIds.length !== TYPE_LEG_COUNT[proposalType] ||
          predictionIds.some(value => !value) ||
          new Set(predictionIds).size !== predictionIds.length ||
          (trackingMode === "MODEL_TRACKING" && proposalType !== "MAIN")) {
        return jsonResponse({ ok: false, error: "INVALID_PROPOSAL_SHAPE" }, 400);
      }
      groups.push({ proposal_type: proposalType, prediction_ids: predictionIds });
      for (const id of predictionIds) allPredictionIds.add(id);
    }
    if (allPredictionIds.size > 24) {
      return jsonResponse({ ok: false, error: "TOO_MANY_PROPOSAL_PREDICTIONS" }, 400);
    }

    const ids = [...allPredictionIds];
    const placeholders = ids.map(() => "?").join(",");
    const predictionSql = "SELECT * FROM predictions WHERE owner_id=? AND id IN (" + placeholders + ")";
    const [mainRows, shardARows, shardBRows] = await Promise.all([
      db.prepare(predictionSql).bind(user.id, ...ids).all<Record<string, unknown>>(),
      predictionsA.prepare(predictionSql).bind(user.id, ...ids).all<Record<string, unknown>>(),
      predictionsB.prepare(predictionSql).bind(user.id, ...ids).all<Record<string, unknown>>(),
    ]);
    const predictionById = new Map<string, Prediction>();
    for (const row of [
      ...(mainRows.results ?? []),
      ...(shardARows.results ?? []),
      ...(shardBRows.results ?? []),
    ]) {
      const prediction = {
        ...row,
        data_coverage: parseCoverage(row["data_coverage"]),
        verified: row["verified"] === true || Number(row["verified"]) === 1,
      } as unknown as Prediction;
      predictionById.set(prediction.id, prediction);
    }
    if (predictionById.size !== ids.length) {
      return jsonResponse({ ok: false, error: "PREDICTION_NOT_FOUND_OR_NOT_OWNED" }, 409);
    }

    const matchIds = [...new Set([...predictionById.values()].map(prediction => prediction.match_id))];
    const matchPlaceholders = matchIds.map(() => "?").join(",");
    const matchRows = await db.prepare(
      "SELECT * FROM matches WHERE owner_id=? AND id IN (" + matchPlaceholders + ")",
    ).bind(user.id, ...matchIds).all<Record<string, unknown>>();
    const matchById = new Map<string, Match>(
      (matchRows.results ?? []).map(row => [String(row["id"]), row as unknown as Match]),
    );
    if (matchById.size !== matchIds.length) {
      return jsonResponse({ ok: false, error: "MATCH_NOT_FOUND_OR_NOT_OWNED" }, 409);
    }

    const now = Date.now();
    const profiles = await loadD1CouponMarketCalibrationProfiles(
      db, predictionsA, predictionsB, user.id, now, "europe",
    );
    const verifiedGroups: Array<{
      input: ProposalInput;
      candidates: StoredCandidate[];
      fingerprint: string;
    }> = [];

    for (const group of groups) {
      const candidates: StoredCandidate[] = [];
      const fixtureIds = new Set<string>();
      for (const predictionId of group.prediction_ids) {
        const prediction = predictionById.get(predictionId)!;
        const match = matchById.get(prediction.match_id)!;
        const coverage = prediction.data_coverage ?? {};
        const rawProbability = finiteNumber(prediction.probability);
        const homeHistoryMatches = Number(coverage["home_history_matches"]);
        const awayHistoryMatches = Number(coverage["away_history_matches"]);
        const modelCoveragePercent = finiteNumber(coverage["model_coverage"] ?? prediction.confidence);

        if (isGlobalPrediction(prediction) ||
            !isActiveCouponGenerationModelVersion(prediction.model_version, "europe") ||
            !isEligibleEuropeanMatch(match) ||
            !isCouponCandidateForFreshQuote(prediction, match, now) ||
            !hasSufficientPredictionEvidence(prediction) ||
            !Number.isInteger(homeHistoryMatches) || homeHistoryMatches < 10 ||
            !Number.isInteger(awayHistoryMatches) || awayHistoryMatches < 10 ||
            !hasMinimumEuropeanTeamHistory(homeHistoryMatches, awayHistoryMatches) ||
            rawProbability == null || rawProbability <= 65 || rawProbability > 100 ||
            modelCoveragePercent == null || modelCoveragePercent < 55 || modelCoveragePercent > 100 ||
            !prediction.rationale?.trim() || !prediction.data_source?.trim() ||
            prediction.settlement_status !== "pending" ||
            String(match.status ?? "").toLowerCase() !== "scheduled" ||
            !match.kickoff_at || brusselsDayKey(new Date(match.kickoff_at)) !== targetDate ||
            !isValidPick(prediction.market, prediction.selection)) {
          return jsonResponse({
            ok: false,
            error: "PROPOSAL_CANDIDATE_NOT_ELIGIBLE",
            prediction_id: predictionId,
          }, 409);
        }

        const fixtureKey = [
          String(match.country ?? "").trim().toLowerCase(),
          String(match.competition ?? "").trim().toLowerCase(),
          String(match.home_team ?? "").trim().toLowerCase(),
          String(match.away_team ?? "").trim().toLowerCase(),
          String(match.kickoff_at ?? ""),
        ].join("|");
        if (fixtureIds.has(fixtureKey)) {
          return jsonResponse({ ok: false, error: "DUPLICATE_FIXTURE_IN_PROPOSAL", prediction_id: predictionId }, 409);
        }
        fixtureIds.add(fixtureKey);

        const calibrated = prediction.model_version.startsWith("MONEYBALL D1 POISSON 1.0")
          ? calibrateCouponLegProbability(
              rawProbability,
              prediction.market,
              prediction.selection,
              profiles,
              match.competition,
              "EUROPA",
            ).effective_probability
          : rawProbability;
        if (!Number.isFinite(calibrated) || calibrated <= 65 || calibrated > 100 ||
            (group.proposal_type === "JACKPOT" && calibrated < 80)) {
          return jsonResponse({
            ok: false,
            error: group.proposal_type === "JACKPOT" ? "JACKPOT_PROPOSAL_PROBABILITY_TOO_LOW" : "CALIBRATED_PROBABILITY_TOO_LOW",
            prediction_id: predictionId,
          }, 409);
        }

        candidates.push({
          prediction,
          match,
          rawProbability,
          calibratedProbability: calibrated,
          homeHistoryMatches,
          awayHistoryMatches,
          modelCoveragePercent,
        });
      }
      const fingerprint = (trackingMode === "MODEL_TRACKING" ? "MODEL_TRACKING|" : "") + group.prediction_ids.slice().sort().join("|");
      verifiedGroups.push({ input: group, candidates, fingerprint });
    }

    if (trackingMode === "MODEL_TRACKING") {
      const existingProposals = await db.prepare(
        "SELECT id FROM coupon_proposals WHERE owner_id=? AND target_date=? " +
          "AND tracking_mode='MODEL_TRACKING' AND status='WAITING_FOR_ODDS'",
      ).bind(user.id, targetDate).all<{ id: string }>();
      const existingIds = (existingProposals.results ?? []).map(row => String(row.id)).filter(Boolean);
      const existingPredictionRows = existingIds.length
        ? await db.prepare(
            "SELECT prediction_id FROM coupon_proposal_legs WHERE owner_id=? AND proposal_id IN (" +
              existingIds.map(() => "?").join(",") + ")",
          ).bind(user.id, ...existingIds).all<{ prediction_id: string }>()
        : { results: [] as { prediction_id: string }[] };
      const existingPredictionIds = new Set(
        (existingPredictionRows.results ?? []).map(row => String(row.prediction_id)),
      );
      const selectedPredictionIds = new Set(selectEuropeanModelTrackingPredictionIds(
        verifiedGroups.map(group => group.input.prediction_ids[0] ?? ""),
        [...existingPredictionIds],
        3,
      ));
      verifiedGroups.splice(
        0,
        verifiedGroups.length,
        ...verifiedGroups.filter(group => selectedPredictionIds.has(group.input.prediction_ids[0] ?? "")),
      );
      if (!verifiedGroups.length) {
        return jsonResponse({
          ok: true,
          target_date: targetDate,
          proposal_groups_saved: 0,
          proposal_legs_saved: 0,
          status: "WAITING_FOR_ODDS",
          tracking_mode: trackingMode,
          disclaimer: "Dzienne trzy miejsca na niezależne typy modelowe są już wykorzystane; brak nowych wpisów.",
        }, 200);
      }
    }

    const createdAt = new Date(now).toISOString();
    const retentionMs = trackingMode === "MODEL_TRACKING" ? 90 * 24 * 60 * 60 * 1000 : 48 * 60 * 60 * 1000;
    const expiresAt = new Date(now + retentionMs).toISOString();
    await db.prepare(
      "UPDATE coupon_proposals SET status='EXPIRED',updated_at=? " +
      "WHERE owner_id=? AND status='WAITING_FOR_ODDS' AND tracking_mode='WAITING_FOR_ODDS' AND expires_at<=?",
    ).bind(createdAt, user.id, createdAt).run();

    const proposalInserts = verifiedGroups.map(({ input, fingerprint }) => db.prepare(
      "INSERT OR IGNORE INTO coupon_proposals " +
      "(id,owner_id,scan_run_id,target_date,proposal_type,status,tracking_mode,target_legs,fingerprint,created_at,updated_at,expires_at) " +
      "SELECT ?,?,?,?,?, 'WAITING_FOR_ODDS',?,?,?,?,?,? " +
      "WHERE ?='WAITING_FOR_ODDS' OR (" +
        "SELECT COUNT(*) FROM coupon_proposals WHERE owner_id=? AND target_date=? " +
          "AND tracking_mode='MODEL_TRACKING' AND status='WAITING_FOR_ODDS')<3",
    ).bind(
      crypto.randomUUID(), user.id,
      typeof body["scan_run_id"] === "string" ? body["scan_run_id"] : null,
      targetDate, input.proposal_type, trackingMode, input.prediction_ids.length, fingerprint,
      createdAt, createdAt, expiresAt,
      trackingMode, user.id, targetDate,
    ));
    const insertResults = await db.batch(proposalInserts);
    if (insertResults.some(result => result.success !== true)) {
      return jsonResponse({ ok: false, error: "PROPOSAL_WRITE_FAILED" }, 503);
    }

    const proposalRows = await Promise.all(verifiedGroups.map(({ input, fingerprint }) =>
      db.prepare(
        "SELECT id,status,tracking_mode FROM coupon_proposals WHERE owner_id=? AND target_date=? AND proposal_type=? AND tracking_mode=? AND fingerprint=? LIMIT 1",
      ).bind(user.id, targetDate, input.proposal_type, trackingMode, fingerprint)
        .first<{ id: string; status: string; tracking_mode: string }>(),
    ));
    const savedGroups = verifiedGroups.filter((_, groupIndex) => Boolean(proposalRows[groupIndex]));
    const legInserts = verifiedGroups.flatMap((group, groupIndex) => {
      const proposal = proposalRows[groupIndex];
      if (!proposal || proposal.status !== "WAITING_FOR_ODDS") return [];
      return group.candidates.map((candidate, legIndex) => db.prepare(
        "INSERT OR IGNORE INTO coupon_proposal_legs " +
        "(id,owner_id,proposal_id,leg_number,prediction_id,match_id,market,selection,raw_probability,calibrated_probability," +
        "home_history_matches,away_history_matches,model_coverage_percent,model_version,kickoff_at,home_team,away_team,competition,country,created_at) " +
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(
        crypto.randomUUID(), user.id, proposal.id, legIndex + 1,
        candidate.prediction.id, candidate.match.id, candidate.prediction.market, candidate.prediction.selection,
        candidate.rawProbability, candidate.calibratedProbability, candidate.homeHistoryMatches, candidate.awayHistoryMatches,
        candidate.modelCoveragePercent, candidate.prediction.model_version, candidate.match.kickoff_at!,
        candidate.match.home_team, candidate.match.away_team, candidate.match.competition ?? "", candidate.match.country ?? "", createdAt,
      ));
    });
    if (legInserts.length) {
      const legResults = await db.batch(legInserts);
      if (legResults.some(result => result.success !== true)) {
        return jsonResponse({ ok: false, error: "PROPOSAL_LEG_WRITE_FAILED" }, 503);
      }
    }

    return jsonResponse({
      ok: true,
      target_date: targetDate,
      proposal_groups_saved: savedGroups.length,
      proposal_legs_saved: legInserts.length,
      status: "WAITING_FOR_ODDS",
      tracking_mode: trackingMode,
      disclaimer: trackingMode === "MODEL_TRACKING"
        ? "Kupony modelowe służą do niezależnego pomiaru skuteczności; nie zawierają kursów ani stawek i nie zmieniają bankrolla."
        : "Propozycje analityczne nie zawierają kursów ani stawek; nie są aktywnymi kuponami i nie zmieniają bankrolla.",
    }, 201);
  } catch (error) {
    console.error("[coupon-proposals] write failed", error instanceof Error ? error.message.slice(0, 180) : "unknown");
    return jsonResponse({ ok: false, error: "COUPON_PROPOSAL_WRITE_FAILED" }, 503);
  }
});
