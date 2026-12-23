import { definePlugin } from "nitro";
import { handleD1ScheduledResults, type D1ScheduledController } from "../utils/d1-scheduled-results-handler";
import { handleD1HighlightlyScheduledResults } from "../utils/d1-highlightly-results-sync";
import { EUROPEAN_ARCHIVE_CRON, runD1EuropeanArchiveBatch } from "../utils/d1-european-season-archive";
import { isOpenFootballArchiveCronEnabled, runD1OpenFootballArchiveBatch } from "../utils/d1-openfootball-archive";
import { runD1GlobalOpenMatchdayArchiveBatch } from "../utils/d1-global-openmatchday-archive";
import type { D1WorkerEnv } from "../utils/d1-auth";

interface CloudflareScheduledHookPayload {
  controller: D1ScheduledController;
  env: D1WorkerEnv;
  context: {
    waitUntil(promise: Promise<unknown>): void;
  };
}

export default definePlugin((nitroApp) => {
  console.log("[moneyball-d1-results-sync] Nitro cloudflare:scheduled hook registered");
  nitroApp.hooks.hook("cloudflare:scheduled", async (payload) => {
    const event = payload as unknown as CloudflareScheduledHookPayload;
    if (event.controller.cron === EUROPEAN_ARCHIVE_CRON) {
      const summary = await runD1EuropeanArchiveBatch(event.env);
      console.log("[moneyball-european-season-archive]", JSON.stringify(summary));
      return;
    }
    if (event.controller.cron === "10,25,40,55 * * * *") {
      if (isOpenFootballArchiveCronEnabled(event.env)) {
        try {
          const summary = await runD1OpenFootballArchiveBatch(event.env);
          console.log("[moneyball-openfootball-archive]", JSON.stringify(summary));
        } catch (error) {
          console.error("[moneyball-openfootball-archive] scheduled import failed", error);
        }
      } else {
        console.log("[moneyball-openfootball-archive] scheduled import disabled; set OPENFOOTBALL_ARCHIVE_ENABLED=true to opt in");
      }
      // GLOBAL has its own worldwide CSV source and does not depend on the
      // API-Football key, OpenFootball's Europe-only archive, or its feature flag.
      try {
        const globalSummary = await runD1GlobalOpenMatchdayArchiveBatch(event.env);
        console.log("[moneyball-global-openmatchday-archive]", JSON.stringify(globalSummary));
      } catch (error) {
        console.error("[moneyball-global-openmatchday-archive] scheduled import failed", error);
      }
      return;
    }
    if (event.controller.cron === "15,45 * * * *") {
      await handleD1HighlightlyScheduledResults(event.controller, event.env);
      return;
    }
    await handleD1ScheduledResults(event.controller, event.env);
  });
});
