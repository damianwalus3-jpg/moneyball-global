import { describe, expect, it } from "vitest";
import { isSupabaseEgressRestriction } from "./supabase-errors";

describe("Supabase egress restriction detection", () => {
  it("recognizes the explicit egress quota violation", () => {
    expect(isSupabaseEgressRestriction({
      status: 402,
      message: "Service restricted: exceed_egress_quota",
    })).toBe(true);
  });

  it("recognizes a 402 quota restriction from the API", () => {
    expect(isSupabaseEgressRestriction({
      statusCode: 402,
      message: "The project is restricted because the usage quota was exceeded.",
    })).toBe(true);
  });

  it("does not mistake ordinary rate limits for an egress restriction", () => {
    expect(isSupabaseEgressRestriction({
      status: 429,
      message: "Too many requests",
    })).toBe(false);
  });

  it("does not classify unrelated payment errors as an egress restriction", () => {
    expect(isSupabaseEgressRestriction({
      status: 402,
      message: "Payment method required",
    })).toBe(false);
  });
});
