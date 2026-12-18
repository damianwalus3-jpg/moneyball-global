import { describe, expect, it } from "vitest";
import {
  buildNewD1ScanPredictions,
  canonicalExistingD1MatchKey,
  canonicalScanImportMatchKey,
  dedupeScanImportMatches,
  hasValidD1ScanVerdict,
  scanPredictionIdentity,
} from "./d1-scan-import";
import type { ParsedMatch, ParsedPrediction } from "../../src/lib/scan-import";

const match = (overrides: Partial<ParsedMatch> = {}): ParsedMatch => ({
  key: "ignored-client-key",
  kickoff_at: "2026-12-17T19:00:00.000Z",
  competition: "Premier League",
  country: "England",
  gender: "men",
  home_team: "Arsenal",
  away_team: "Chelsea",
  ...overrides,
});

const prediction = (overrides: Partial<ParsedPrediction> = {}): ParsedPrediction => ({
  matchKey: canonicalScanImportMatchKey(match()),
  market: "1X2",
  selection: "1",
  probability: 70,
  odds: 1.8,
  confidence: "HIGH",
  verdict: "WYBRANY",
  rationale: "Forma i przewaga własnego boiska",
  model_version: "MANUAL_IMPORT",
  group_name: "TEST",
  ...overrides,
});

describe("D1 CSV scan import helpers", () => {
  it("recomputes canonical match keys and ignores untrusted client keys", () => {
    expect(canonicalScanImportMatchKey(match())).toBe(
      "2026-12-17T19:00|arsenal|chelsea|premier league|men",
    );
  });

  it("treats a legacy NULL gender as men's default when finding existing D1 matches", () => {
    const incoming = match();
    const existing = canonicalExistingD1MatchKey({
      kickoff_at: incoming.kickoff_at,
      competition: incoming.competition,
      country: incoming.country,
      gender: null,
      home_team: incoming.home_team,
      away_team: incoming.away_team,
    });
    expect(existing).toBe(canonicalScanImportMatchKey(incoming));
  });

  it("deduplicates matches by the same Brussels match identity", () => {
    const first = match();
    const duplicate = match({ key: "attacker-key", home_team: "Arsenal" });
    const another = match({ away_team: "Liverpool" });
    expect(dedupeScanImportMatches([first, duplicate, another])).toHaveLength(2);
  });

  it("deduplicates predictions against existing rows across D1 stores", () => {
    const id = "match-1";
    const p = prediction();
    const identity = scanPredictionIdentity(id, p);
    const result = buildNewD1ScanPredictions(
      [p, p, prediction({ selection: "X" })],
      new Map([[p.matchKey, id]]),
      new Set([identity]),
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.selection).toBe("X");
    expect(result[0]?.match_id).toBe(id);
  });

  it("fails closed when any prediction cannot be linked to an imported match", () => {
    expect(() => buildNewD1ScanPredictions(
      [prediction({ matchKey: "unknown" })],
      new Map(),
      new Set(),
    )).toThrow(/powiązać prognozy/);
  });
});


describe("strict D1 CSV selection threshold", () => {
  it("allows selected predictions only strictly above 65 percent", () => {
    expect(hasValidD1ScanVerdict(65, "WYBRANY")).toBe(false);
    expect(hasValidD1ScanVerdict(65.01, "WYBRANY")).toBe(true);
    expect(hasValidD1ScanVerdict(null, "WYBRANY")).toBe(false);
  });

  it("continues to permit rejected predictions without a probability", () => {
    expect(hasValidD1ScanVerdict(null, "ODRZUCONY")).toBe(true);
    expect(hasValidD1ScanVerdict(20, "ODRZUCONY")).toBe(true);
  });

  it("rejects unknown verdict labels", () => {
    expect(hasValidD1ScanVerdict(90, "FINAL")).toBe(false);
  });
});
