import { definePlugin } from "nitro";
import { handleD1ScheduledResults, type D1ScheduledController } from "../utils/d1-scheduled-results-handler";
import { handleD1HighlightlyScheduledResults } from "../utils/d1-highlightly-results-sync";
import { EUROPEAN_ARCHIVE_CRON, runD1EuropeanArchiveBatch } from "../utils/d1-european-season-archive";
import { isOpenFootballArchiveCronEnabled, runD1OpenFootballArchiveBatch } from "../utils/d1-openfootball-archive";
import { isGlobalG3ImportCronSlot, runD1ScheduledGlobalG3OddsPapiStep } from "../utils/d1-global-g3-oddspapi-scheduler";
import { runD1ScheduledGlobalG3OddsApiIoStep } from "../utils/d1-global-g3-oddsapiio-scheduler";
import { runD1ScheduledGlobalPropLineOddsStep } from "../utils/d1-global-propline-scheduler";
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
      if (!isOpenFootballArchiveCronEnabled(event.env)) {
        console.log("[moneyball-openfootball-archive] scheduled import disabled; set OPENFOOTBALL_ARCHIVE_ENABLED=true to opt in");
        return;
      }
      const summary = await runD1OpenFootballArchiveBatch(event.env);
      console.log("[moneyball-openfootball-archive]", JSON.stringify(summary));
      return;
    }
    if (event.controller.cron === "15,45 * * * *") {
      await handleD1HighlightlyScheduledResults(event.controller, event.env);
      return;
    }
    await handleD1ScheduledResults(event.controller, event.env);
    // GLOBAL fresh prematch quotes run independently of the phone/browser session.
    // The existing 30-minute cron is reused; the bounded importer reserves at
    // most seven PropLine requests per slot and rotates supported competitions.
    if (event.controller.cron === "*/30 * * * *") {
      const globalPropLineProgress = await runD1ScheduledGlobalPropLineOddsStep(
        event.env,
        event.controller.scheduledTime,
      );
      console.log("[moneyball-global-propline-scheduled]", JSON.stringify(globalPropLineProgress));
    }
    // One bounded G3 history step after the normal result pipeline. Cloudflare
    // waits for the scheduled handler promise (up to 15 minutes), so await this
    // single bounded task directly and make its outcome visible in cron logs.
    // The importer checks key configuration, one-owner scope, FREE plan and
    // monthly discovery quota before any restricted provider call.
    if (isGlobalG3ImportCronSlot(event.controller.scheduledTime)) {
      const oddsApiIoProgress = await runD1ScheduledGlobalG3OddsApiIoStep(event.env);
      console.log("[moneyball-global-g3-oddsapiio-scheduled]", JSON.stringify(oddsApiIoProgress));
      const oddsPapiProgress = await runD1ScheduledGlobalG3OddsPapiStep(event.env);
      console.log("[moneyball-global-g3-oddspapi-scheduled]", JSON.stringify(oddsPapiProgress));
    }
  });
});
