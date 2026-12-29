import { describe, expect, it } from "vitest";
import {
  classifyReadinessQueryFailure,
  createReadinessStageError,
  getReadinessDiagnosticCode,
} from "./d1-readiness-diagnostic";

describe("GLOBAL readiness query diagnostics", () => {
  it("classifies D1 rolling resource failures without exposing the raw database message", () => {
    const error = new Error("D1_ERROR: SQLITE_BUSY: resource limit exceeded for this database");
    expect(classifyReadinessQueryFailure(error)).toBe("D1_RESOURCE_LIMIT");
    const wrapped = createReadinessStageError("GLOBAL_G3_READINESS_STAGE", "OWNER_MARKET_QUOTES", error);
    expect(wrapped.message).toBe("GLOBAL_G3_READINESS_STAGE:OWNER_MARKET_QUOTES:D1_RESOURCE_LIMIT");
    expect(getReadinessDiagnosticCode(wrapped)).toBe("OWNER_MARKET_QUOTES_D1_RESOURCE_LIMIT");
  });

  it("maps known query markers to stable public diagnostic codes", () => {
    const wrapped = createReadinessStageError(
      "GLOBAL_G3_READINESS_STAGE",
      "ODDS_ARCHIVE_MATCHES",
      new Error("GLOBAL_G3_ODDS_ARCHIVE_MATCH_READ_FAILED"),
    );
    expect(wrapped.message).toBe("GLOBAL_G3_READINESS_STAGE:ODDS_ARCHIVE_MATCHES:ODDS_ARCHIVE_QUERY_FAILED");
    expect(getReadinessDiagnosticCode(wrapped)).toBe("ODDS_ARCHIVE_MATCHES_ODDS_ARCHIVE_QUERY_FAILED");
  });

  it("does not overwrite an already classified stage failure", () => {
    const original = new Error("GLOBAL_G3_READINESS_STAGE:OWNER_HISTORY:D1_RESOURCE_LIMIT");
    expect(createReadinessStageError("GLOBAL_GENERATOR_READINESS_STAGE", "G3", original)).toBe(original);
  });

  it("fails closed with a generic code for unknown failures", () => {
    expect(getReadinessDiagnosticCode(new Error("secret SQL text with owner ids"))).toBe("READINESS_QUERY_FAILED");
  });
});
