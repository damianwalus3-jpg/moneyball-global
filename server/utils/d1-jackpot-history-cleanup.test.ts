import { describe, expect, it } from "vitest";
import {
  isJackpotDailyRequestId,
  JACKPOT_DAILY_REQUEST_ID_GLOB,
} from "./d1-jackpot-history-cleanup";

describe("JACKPOT PRIME history reset", () => {
  it("recognizes only current daily JACKPOT request IDs for Europe and GLOBAL", () => {
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612261003")).toBe(true);
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612262003")).toBe(true);
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612261983")).toBe(true);
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612261993")).toBe(false);
  });

  it("does not match MAIN, MEGA or TADZIA idempotency receipts", () => {
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612261001")).toBe(false);
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612261002")).toBe(false);
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612261004")).toBe(false);
    expect(isJackpotDailyRequestId("00000000-0000-4000-8000-202612262999")).toBe(false);
    expect(isJackpotDailyRequestId("legacy-request-id")).toBe(false);
  });

  it("uses a SQL GLOB restricted to the daily JACKPOT idempotency namespace", () => {
    expect(JACKPOT_DAILY_REQUEST_ID_GLOB).toBe(
      "00000000-0000-4000-8000-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][12][0-9][0-9]3",
    );
  });
});
