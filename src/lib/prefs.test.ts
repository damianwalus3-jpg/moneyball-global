import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPrefs, savePrefs } from "./prefs";

describe("local UI preferences", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("uses the empty currency default when no preference exists", () => {
    expect(readPrefs()).toEqual({ currency: "" });
  });

  it("round-trips the currency label and stores it in the legacy preference slot", () => {
    savePrefs({ currency: " EUR " });
    expect(readPrefs()).toEqual({ currency: "EUR" });
    expect(localStorage.getItem("moneyball.prefs.v1")).toBe(JSON.stringify({ currency: "EUR" }));
  });

  it("recovers safely from corrupted or unexpected local preference values", () => {
    localStorage.setItem("moneyball.prefs.v1", "{bad");
    expect(readPrefs()).toEqual({ currency: "" });
    localStorage.setItem("moneyball.prefs.v1", JSON.stringify({ currency: 123 }));
    expect(readPrefs()).toEqual({ currency: "" });
  });

  it("limits the display currency label to a bounded length", () => {
    savePrefs({ currency: "X".repeat(100) });
    expect(readPrefs().currency).toHaveLength(12);
  });
});
