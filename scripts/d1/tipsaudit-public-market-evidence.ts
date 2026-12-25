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
  split: "development" | "validation" | "untouched_holdout";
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
    candidates,
  };
}
