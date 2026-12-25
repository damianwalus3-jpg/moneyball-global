import { definePlugin } from "nitro";
import { handleD1ScheduledResults, type D1ScheduledController } from "../utils/d1-scheduled-results-handler";
import { handleD1HighlightlyScheduledResults } from "../utils/d1-highlightly-results-sync";
import { EUROPEAN_ARCHIVE_CRON, runD1EuropeanArchiveBatch } from "../utils/d1-european-season-archive";
import { isOpenFootballArchiveCronEnabled, runD1OpenFootballArchiveBatch } from "../utils/d1-openfootball-archive";
import { runD1ScheduledGlobalG3OddsPapiStep } from "../utils/d1-global-g3-oddspapi-scheduler";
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
    // One bounded G3 history step after the normal result pipeline. The
    // importer checks the configured key, exactly one active owner, FREE
    // OddsPapi plan and monthly discovery budget before making provider calls.
    if (event.controller.cron === "*/30 * * * *") {
      // Do not delay verified-result processing or exceed the scheduled
      // request's foreground budget; Cloudflare keeps this bounded task alive.
      event.context.waitUntil(
        runD1ScheduledGlobalG3OddsPapiStep(event.env)
          .then(progress => {
            console.log("[moneyball-global-g3-oddspapi-scheduled]", JSON.stringify(progress));
          })
          .catch(error => {
            console.error(
              "[moneyball-global-g3-oddspapi-scheduled] failed",
              error instanceof Error ? error.message.slice(0, 180) : "UNKNOWN_ERROR",
            );
          }),
      );
    }
  });
});
