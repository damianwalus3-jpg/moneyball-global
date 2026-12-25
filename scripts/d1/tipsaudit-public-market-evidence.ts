export interface TipsAuditPublicMarketRow {
  id: string;
  kickoff_utc: string;
  league: string;
  country: string;
  home: string;
  away: string;
  result: string;
  record_hash: string;
  pin_open_home: number;
  pin_open_draw: number;
  pin_open_away: number;
  teams_reversed_after_logging: boolean;
}

export interface TipsAuditTarget {
  id: string;
  kickoff_at: string;
  country: string;
  competition: string;
  home_team: string;
  away_team: string;
}

export interface TipsAuditMarketCandidate {
  target_id: string;
  source_id: string;
  record_hash: string;
  kickoff_at: string;
  source_kickoff_at: string;
  snapshot_day: string;
  pin_open: [number, number, number];
  country: string;
  league: string;
  home: string;
  away: string;
  split: "development" | "validation" | "untouched_holdout";
}

export interface TipsAuditMatchDiagnostics {
  source_rows_with_ordered_team_pair_match: number;
  source_rows_with_reversed_team_pair_match: number;
  source_rows_with_country_and_ordered_team_pair_match: number;
  source_rows_with_competition_and_ordered_team_pair_match: number;
  source_rows_with_exact_scope_and_ordered_team_pair_match: number;
  source_rows_with_exact_scope_and_ordered_pair_within_6h: number;
  source_rows_with_exact_scope_and_ordered_pair_within_24h: number;
  source_rows_with_exact_scope_and_reversed_team_pair_match: number;
  nearest_exact_scope_ordered_pair_kickoff_delta_minutes: number | null;
}

export interface TipsAuditMarketCoverage {
  source_rows: number;
  valid_rows: number;
  rejected_rows: number;
  exact_fixture_candidates: number;
  accepted_unique_candidates: number;
  ambiguous_source_rows: number;
  ambiguous_target_matches: number;
  validation_candidates: number;
  holdout_candidates: number;
  development_candidates: number;
  snapshot_days_required: number;
  match_diagnostics: TipsAuditMatchDiagnostics;
  candidates: TipsAuditMarketCandidate[];
}

function normalize(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim().replace(/\s+/g, " ");
}

function parseCsv(input: string): string[][] {
  const csv = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index]!;
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && csv[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some(value => value.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error("TIPSAUDIT_CSV_INVALID_UNCLOSED_QUOTE");
  if (cell.length || row.length) {
    row.push(cell);
    if (row.some(value => value.trim() !== "")) rows.push(row);
  }
  return rows;
}

function safeOdds(value: string): number | null {
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 1 && parsed <= 1000 ? parsed : null;
}

function parseBooleanFlag(value: string): boolean {
  return ["1", "true", "yes"].includes(value.trim().toLowerCase());
}

/**
 * Parse only the CC-BY TipsAudit dataset's pre-match Pinnacle triplet. We
 * deliberately ignore pin_close_* and best_soft_* because closing snapshots
 * can be stale and best-soft may include exchanges/mixed venue labels.
 */
export function parseTipsAuditPublicMarketCsv(csv: string): {
  rows: TipsAuditPublicMarketRow[];
  rejected_rows: number;
  source_rows: number;
} {
  if (new TextEncoder().encode(csv).byteLength > 8 * 1024 * 1024) {
    throw new Error("TIPSAUDIT_CSV_TOO_LARGE");
  }
  const parsed = parseCsv(csv);
  if (parsed.length < 2) throw new Error("TIPSAUDIT_CSV_EMPTY");
  const headers = parsed[0]!.map(value => value.trim().toLowerCase());
  const required = [
    "id", "kickoff_utc", "league", "country", "home", "away", "result",
    "pin_open_home", "pin_open_draw", "pin_open_away", "record_hash",
    "teams_reversed_after_logging",
  ];
  const index = new Map(headers.map((header, i) => [header, i]));
  const missing = required.filter(header => !index.has(header));
  if (missing.length) throw new Error("TIPSAUDIT_CSV_REQUIRED_COLUMNS_MISSING:" + missing.join(","));

  const rows: TipsAuditPublicMarketRow[] = [];
  let rejected = 0;
  for (let rowIndex = 1; rowIndex < parsed.length; rowIndex += 1) {
    const cells = parsed[rowIndex]!;
    const get = (name: string) => String(cells[index.get(name)!] ?? "").trim();
    const id = get("id");
    const kickoff = Date.parse(get("kickoff_utc"));
    const league = get("league");
    const country = get("country");
    const home = get("home");
    const away = get("away");
    const result = get("result").toUpperCase();
    const recordHash = get("record_hash").toLowerCase();
    const one = safeOdds(get("pin_open_home"));
    const draw = safeOdds(get("pin_open_draw"));
    const two = safeOdds(get("pin_open_away"));
    const reversed = parseBooleanFlag(get("teams_reversed_after_logging"));
    if (!id || !Number.isFinite(kickoff) || !league || !country ||
        !normalize(home) || !normalize(away) || normalize(home) === normalize(away) ||
        !["1", "X", "2"].includes(result) || !/^[a-f0-9]{16}$/.test(recordHash) ||
        one == null || draw == null || two == null || reversed) {
      rejected += 1;
      continue;
    }
    rows.push({
      id,
      kickoff_utc: new Date(kickoff).toISOString(),
      league,
      country,
      home,
      away,
      result,
      record_hash: recordHash,
      pin_open_home: one,
      pin_open_draw: draw,
      pin_open_away: two,
      teams_reversed_after_logging: false,
    });
  }
  return {
    rows,
    rejected_rows: rejected,
    source_rows: Math.max(0, parsed.length - 1),
  };
}

function snapshotDayForKickoff(kickoff: number): string {
  return new Date(kickoff).toISOString().slice(0, 10);
}

function classifySplits(targets: TipsAuditTarget[]): Map<string, TipsAuditMarketCandidate["split"]> {
  const sorted = [...targets].sort((a, b) =>
    Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.id.localeCompare(b.id)
  );
  const developmentEnd = Math.floor(sorted.length * 0.6);
  const validationEnd = Math.floor(sorted.length * 0.8);
  const result = new Map<string, TipsAuditMarketCandidate["split"]>();
  sorted.forEach((target, index) => {
    result.set(target.id, index < developmentEnd ? "development"
      : index < validationEnd ? "validation"
      : "untouched_holdout");
  });
  return result;
}

/**
 * Aggregate-only diagnostics explain why public source rows do not map to
 * owner fixtures. These counters never expose fixture names or owner IDs and
 * are intentionally not used to relax the exact-match acceptance rule.
 */
function buildTipsAuditMatchDiagnostics(
  sourceRows: TipsAuditPublicMarketRow[],
  targets: TipsAuditTarget[],
): TipsAuditMatchDiagnostics {
  const targetsByOrderedPair = new Map<string, TipsAuditTarget[]>();
  for (const target of targets) {
    const key = JSON.stringify([normalize(target.home_team), normalize(target.away_team)]);
    const values = targetsByOrderedPair.get(key) ?? [];
    values.push(target);
    targetsByOrderedPair.set(key, values);
  }

  const diagnostics: TipsAuditMatchDiagnostics = {
    source_rows_with_ordered_team_pair_match: 0,
    source_rows_with_reversed_team_pair_match: 0,
    source_rows_with_country_and_ordered_team_pair_match: 0,
    source_rows_with_competition_and_ordered_team_pair_match: 0,
    source_rows_with_exact_scope_and_ordered_team_pair_match: 0,
    source_rows_with_exact_scope_and_ordered_pair_within_6h: 0,
    source_rows_with_exact_scope_and_ordered_pair_within_24h: 0,
    source_rows_with_exact_scope_and_reversed_team_pair_match: 0,
    nearest_exact_scope_ordered_pair_kickoff_delta_minutes: null,
  };
  let nearestDeltaMinutes = Number.POSITIVE_INFINITY;

  for (const source of sourceRows) {
    const ordered = targetsByOrderedPair.get(JSON.stringify([
      normalize(source.home), normalize(source.away),
    ])) ?? [];
    const reversed = targetsByOrderedPair.get(JSON.stringify([
      normalize(source.away), normalize(source.home),
    ])) ?? [];
    if (ordered.length) diagnostics.source_rows_with_ordered_team_pair_match += 1;
    if (reversed.length) diagnostics.source_rows_with_reversed_team_pair_match += 1;

    const sourceCountry = normalize(source.country);
    const sourceCompetition = normalize(source.league);
    const sourceKickoff = Date.parse(source.kickoff_utc);
    let countryMatch = false;
    let competitionMatch = false;
    let exactScopeMatch = false;
    let withinSixHours = false;
    let withinTwentyFourHours = false;

    for (const target of ordered) {
      const sameCountry = normalize(target.country) === sourceCountry;
      const sameCompetition = normalize(target.competition) === sourceCompetition;
      countryMatch ||= sameCountry;
      competitionMatch ||= sameCompetition;
      if (!sameCountry || !sameCompetition) continue;
      exactScopeMatch = true;
      const deltaMinutes = Math.abs(Date.parse(target.kickoff_at) - sourceKickoff) / 60_000;
      if (Number.isFinite(deltaMinutes)) {
        nearestDeltaMinutes = Math.min(nearestDeltaMinutes, deltaMinutes);
        withinSixHours ||= deltaMinutes <= 6 * 60;
        withinTwentyFourHours ||= deltaMinutes <= 24 * 60;
      }
    }

    if (countryMatch) diagnostics.source_rows_with_country_and_ordered_team_pair_match += 1;
    if (competitionMatch) diagnostics.source_rows_with_competition_and_ordered_team_pair_match += 1;
    if (exactScopeMatch) diagnostics.source_rows_with_exact_scope_and_ordered_team_pair_match += 1;
    if (withinSixHours) diagnostics.source_rows_with_exact_scope_and_ordered_pair_within_6h += 1;
    if (withinTwentyFourHours) diagnostics.source_rows_with_exact_scope_and_ordered_pair_within_24h += 1;

    const exactScopeReversed = reversed.some(target =>
      normalize(target.country) === sourceCountry &&
      normalize(target.competition) === sourceCompetition
    );
    if (exactScopeReversed) diagnostics.source_rows_with_exact_scope_and_reversed_team_pair_match += 1;
  }

  diagnostics.nearest_exact_scope_ordered_pair_kickoff_delta_minutes =
    Number.isFinite(nearestDeltaMinutes) ? Math.round(nearestDeltaMinutes * 10) / 10 : null;
  return diagnostics;
}

/**
 * Require a full exact fixture identity: normalized country, exact competition,
 * ordered home/away names and kickoff within six hours. Date-only matches are
 * explicitly rejected. Every source row and target may link at most once.
 */
export function matchTipsAuditRowsToGlobalTargets(
  sourceRows: TipsAuditPublicMarketRow[],
  targets: TipsAuditTarget[],
): TipsAuditMarketCoverage {
  const byScopeAndTeams = new Map<string, TipsAuditTarget[]>();
  for (const target of targets) {
    const key = JSON.stringify([
      normalize(target.country),
      normalize(target.competition),
      normalize(target.home_team),
      normalize(target.away_team),
    ]);
    const values = byScopeAndTeams.get(key) ?? [];
    values.push(target);
    byScopeAndTeams.set(key, values);
  }
  const splitByTarget = classifySplits(targets);
  const candidateRows: Array<{ source: TipsAuditPublicMarketRow; target: TipsAuditTarget }> = [];
  let exactFixtureCandidates = 0;
  let ambiguousSourceRows = 0;
  for (const source of sourceRows) {
    const key = JSON.stringify([
      normalize(source.country),
      normalize(source.league),
      normalize(source.home),
      normalize(source.away),
    ]);
    const sourceKickoff = Date.parse(source.kickoff_utc);
    const candidates = (byScopeAndTeams.get(key) ?? []).filter(target =>
      Math.abs(Date.parse(target.kickoff_at) - sourceKickoff) <= 6 * 60 * 60 * 1000
    );
    if (candidates.length > 1) {
      ambiguousSourceRows += 1;
      continue;
    }
    if (candidates.length !== 1) continue;
    exactFixtureCandidates += 1;
    candidateRows.push({ source, target: candidates[0]! });
  }

  const sourceCountsByTarget = new Map<string, number>();
  for (const candidate of candidateRows) {
    sourceCountsByTarget.set(candidate.target.id, (sourceCountsByTarget.get(candidate.target.id) ?? 0) + 1);
  }
  const ambiguousTargets = new Set(
    [...sourceCountsByTarget.entries()].filter(([, count]) => count > 1).map(([id]) => id)
  );
  const candidates: TipsAuditMarketCandidate[] = candidateRows
    .filter(candidate => !ambiguousTargets.has(candidate.target.id))
    .map(({ source, target }) => ({
      target_id: target.id,
      source_id: source.id,
      record_hash: source.record_hash,
      kickoff_at: target.kickoff_at,
      source_kickoff_at: source.kickoff_utc,
      snapshot_day: snapshotDayForKickoff(Date.parse(source.kickoff_utc)),
      pin_open: [source.pin_open_home, source.pin_open_draw, source.pin_open_away],
      country: source.country,
      league: source.league,
      home: source.home,
      away: source.away,
      split: splitByTarget.get(target.id) ?? "development",
    }));

  const count = (split: TipsAuditMarketCandidate["split"]) =>
    candidates.filter(candidate => candidate.split === split).length;
  return {
    source_rows: sourceRows.length,
    valid_rows: sourceRows.length,
    rejected_rows: 0,
    exact_fixture_candidates: exactFixtureCandidates,
    accepted_unique_candidates: candidates.length,
    ambiguous_source_rows: ambiguousSourceRows,
    ambiguous_target_matches: ambiguousTargets.size,
    validation_candidates: count("validation"),
    holdout_candidates: count("untouched_holdout"),
    development_candidates: count("development"),
    snapshot_days_required: new Set(candidates.map(candidate => candidate.snapshot_day)).size,
    match_diagnostics: buildTipsAuditMatchDiagnostics(sourceRows, targets),
    candidates,
  };
}

export interface TipsAuditManifestSnapshot {
  snapshot_at: string;
  sha256: string;
  predictions: number;
  json_path: string;
  ots_path: string;
}

export interface TipsAuditSnapshotVerification {
  verified: boolean;
  reason:
    | "VERIFIED"
    | "SNAPSHOT_HASH_MISMATCH"
    | "SNAPSHOT_JSON_INVALID"
    | "SNAPSHOT_NOT_PRE_KICKOFF"
    | "SNAPSHOT_ROW_NOT_FOUND"
    | "SNAPSHOT_RECORD_HASH_MISMATCH"
    | "SNAPSHOT_FIXTURE_IDENTITY_MISMATCH"
    | "SNAPSHOT_NOT_LOGGED_PRE_KICKOFF"
    | "SNAPSHOT_TEAMS_REVERSED"
    | "SNAPSHOT_PRICE_FILLED_AFTER_KICKOFF";
  snapshot_at: string | null;
  snapshot_sha256: string;
  ots_path: string;
}

export function parseTipsAuditManifestCsv(csv: string): TipsAuditManifestSnapshot[] {
  const parsed = parseCsv(csv);
  if (parsed.length < 2) throw new Error("TIPSAUDIT_MANIFEST_EMPTY");
  const headers = parsed[0]!.map(value => value.trim().toLowerCase());
  const index = new Map(headers.map((header, i) => [header, i]));
  const required = ["snapshot_utc", "sha256", "predictions", "ots"];
  const missing = required.filter(header => !index.has(header));
  if (missing.length) throw new Error("TIPSAUDIT_MANIFEST_COLUMNS_MISSING:" + missing.join(","));
  const rows: TipsAuditManifestSnapshot[] = [];
  for (let rowIndex = 1; rowIndex < parsed.length; rowIndex += 1) {
    const cells = parsed[rowIndex]!;
    const get = (name: string) => String(cells[index.get(name)!] ?? "").trim();
    const rawSnapshotAt = get("snapshot_utc");
    const snapshotAt = rawSnapshotAt.replace(
      /^(\\d{4}-\\d{2}-\\d{2})T(\\d{2})-(\\d{2})-(\\d{2})Z$/,
      "$1T$2:$3:$4Z",
    );
    const sha256 = get("sha256").toLowerCase();
    const predictions = Number(get("predictions"));
    const otsPath = get("ots");
    const jsonPath = otsPath.endsWith(".ots") ? otsPath.slice(0, -4) : "";
    if (!Number.isFinite(Date.parse(snapshotAt)) || !/^[a-f0-9]{64}$/.test(sha256) ||
        !Number.isSafeInteger(predictions) || predictions < 0 ||
        !jsonPath.startsWith("data/track-") || !jsonPath.endsWith(".json")) continue;
    rows.push({
      snapshot_at: snapshotAt,
      sha256,
      predictions,
      json_path: jsonPath,
      ots_path: otsPath,
    });
  }
  return rows.sort((a, b) => Date.parse(a.snapshot_at) - Date.parse(b.snapshot_at));
}

export function latestTipsAuditSnapshotBeforeKickoff(
  manifest: TipsAuditManifestSnapshot[],
  kickoffAt: string,
): TipsAuditManifestSnapshot | null {
  const kickoff = Date.parse(kickoffAt);
  if (!Number.isFinite(kickoff)) return null;
  const eligible = manifest.filter(row => Date.parse(row.snapshot_at) < kickoff);
  return eligible.at(-1) ?? null;
}

function sha256Hex(value: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)).then(digest =>
    Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
  );
}

export async function verifyTipsAuditPreKickoffSnapshot(input: {
  candidate: TipsAuditMarketCandidate;
  manifest: TipsAuditManifestSnapshot;
  snapshot_json: string;
}): Promise<TipsAuditSnapshotVerification> {
  const { candidate, manifest, snapshot_json } = input;
  const base = {
    snapshot_at: null as string | null,
    snapshot_sha256: manifest.sha256,
    ots_path: manifest.ots_path,
  };
  if (await sha256Hex(snapshot_json) !== manifest.sha256) {
    return { verified: false, reason: "SNAPSHOT_HASH_MISMATCH", ...base };
  }
  let snapshot: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(snapshot_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("unexpected snapshot shape");
    }
    snapshot = parsed as Record<string, unknown>;
  } catch {
    return { verified: false, reason: "SNAPSHOT_JSON_INVALID", ...base };
  }
  const generatedAt = String(snapshot["generated_at"] ?? "");
  const generatedAtMs = Date.parse(generatedAt);
  const kickoffMs = Date.parse(candidate.kickoff_at);
  if (!Number.isFinite(generatedAtMs) || !Number.isFinite(kickoffMs) || generatedAtMs >= kickoffMs) {
    return { verified: false, reason: "SNAPSHOT_NOT_PRE_KICKOFF", ...base };
  }
  const predictions = Array.isArray(snapshot["predictions"]) ? snapshot["predictions"] : [];
  const row = predictions.find(value =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
    String((value as Record<string, unknown>)["id"] ?? "") === candidate.source_id
  ) as Record<string, unknown> | undefined;
  if (!row) return { verified: false, reason: "SNAPSHOT_ROW_NOT_FOUND", ...base };
  if (String(row["hash"] ?? "").toLowerCase() !== candidate.record_hash) {
    return { verified: false, reason: "SNAPSHOT_RECORD_HASH_MISMATCH", ...base };
  }
  const fixtureMatches =
    Date.parse(String(row["kickoff_utc"] ?? "")) === Date.parse(candidate.source_kickoff_at) &&
    normalize(row["league"]) === normalize(candidate.league) &&
    normalize(row["country"]) === normalize(candidate.country) &&
    normalize(row["home"]) === normalize(candidate.home) &&
    normalize(row["away"]) === normalize(candidate.away);
  if (!fixtureMatches) {
    return { verified: false, reason: "SNAPSHOT_FIXTURE_IDENTITY_MISMATCH", ...base };
  }
  const teamsReversed = row["teams_reversed_after_logging"] === true ||
    row["teams_reversed_after_logging"] === 1 ||
    String(row["teams_reversed_after_logging"] ?? "").trim() === "1";
  if (teamsReversed) {
    return { verified: false, reason: "SNAPSHOT_TEAMS_REVERSED", ...base };
  }
  const loggedBeforeKickoff = row["logged_before_kickoff"] === true ||
    row["logged_before_kickoff"] === 1 ||
    String(row["logged_before_kickoff"] ?? "").trim() === "1";
  if (!loggedBeforeKickoff) {
    return { verified: false, reason: "SNAPSHOT_NOT_LOGGED_PRE_KICKOFF", ...base };
  }
  const filledAt = String(row["pin_filled_at_utc"] ?? "").trim();
  if (filledAt) {
    const filledAtMs = Date.parse(filledAt);
    if (!Number.isFinite(filledAtMs) || filledAtMs >= kickoffMs) {
      return { verified: false, reason: "SNAPSHOT_PRICE_FILLED_AFTER_KICKOFF", ...base };
    }
  }
  return { verified: true, reason: "VERIFIED", snapshot_at: generatedAt, snapshot_sha256: manifest.sha256, ots_path: manifest.ots_path };
}
