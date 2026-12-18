import { describe, expect, it } from "vitest";
import { summarizeD1ImportMarker } from "./d1-import-readiness";

describe("D1 migration readiness markers", () => {
  it("reports complete only when the verified marker and source/destination counts agree", () => {
    expect(summarizeD1ImportMarker({
      status: "complete",
      imported_rows: 80_123,
      expected_rows: 80_123,
    })).toEqual({ status: "complete", complete: true });
  });

  it("rejects a complete marker when counts differ or are absent", () => {
    expect(summarizeD1ImportMarker({
      status: "complete",
      imported_rows: 80_122,
      expected_rows: 80_123,
    })).toEqual({ status: "count_mismatch", complete: false });
    expect(summarizeD1ImportMarker({
      status: "complete",
      imported_rows: 80_123,
      expected_rows: null,
    })).toEqual({ status: "count_mismatch", complete: false });
  });

  it("does not promote a pending or in-progress marker even if counts currently match", () => {
    expect(summarizeD1ImportMarker({
      status: "in_progress",
      imported_rows: 80,
      expected_rows: 80,
    })).toEqual({ status: "in_progress", complete: false });
    expect(summarizeD1ImportMarker({
      status: "pending",
      imported_rows: 0,
      expected_rows: 0,
    })).toEqual({ status: "pending", complete: false });
  });

  it("distinguishes a missing marker from a completed import", () => {
    expect(summarizeD1ImportMarker(null)).toEqual({ status: "missing", complete: false });
  });
});
