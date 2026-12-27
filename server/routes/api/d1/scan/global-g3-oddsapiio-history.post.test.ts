import { describe, expect, it, vi } from "vitest";
import type { D1DatabaseBinding } from "../../../../utils/d1-auth";
import { runGlobalG3OddsApiIoHistoryAction } from "./global-g3-oddsapiio-history.post";

describe("GLOBAL G3 Odds-API.io source scope guard", () => {
  it.each(["initialize", "step"] as const)(
    "rejects %s without reading D1 or processing Europe-only rows",
    async (action) => {
      const prepare = vi.fn(() => {
        throw new Error("D1 must not be queried for an incompatible source");
      });
      const db = { prepare } as unknown as D1DatabaseBinding;

      const response = await runGlobalG3OddsApiIoHistoryAction(db, db, "owner-a", action);

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject({
        ok: false,
        error: "ODDSAPIIO_G3_SOURCE_OUTSIDE_GLOBAL_SCOPE",
        source_country: "England",
        source_competition: "Premier League",
        global_scope_excludes_europe: true,
        no_rows_processed: true,
      });
      expect(prepare).not.toHaveBeenCalled();
    },
  );

  it("keeps a read-only status endpoint and marks the legacy archive as incompatible", async () => {
    const statement = {
      bind() { return statement; },
      async first() { return null; },
    };
    const prepare = vi.fn(() => statement);
    const db = { prepare } as unknown as D1DatabaseBinding;

    const response = await runGlobalG3OddsApiIoHistoryAction(db, db, "owner-a", "status");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      source_scope_compatible_with_global: false,
      source_scope_reason: "ENGLAND_PREMIER_LEAGUE_IS_GEOGRAPHIC_EUROPE",
      phase: "not_started",
      provider: "Odds-API.io",
    });
    expect(prepare).toHaveBeenCalledOnce();
  });
});
