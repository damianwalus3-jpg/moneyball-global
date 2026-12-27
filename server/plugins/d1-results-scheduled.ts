import { definePlugin } from "nitro";
import { handleD1ScheduledResults, type D1ScheduledController } from "../utils/d1-scheduled-results-handler";
import { handleD1HighlightlyScheduledResults } from "../utils/d1-highlightly-results-sync";
import { EUROPEAN_ARCHIVE_CRON, runD1EuropeanArchiveBatch } from "../utils/d1-european-season-archive";
import { isOpenFootballArchiveCronEnabled, runD1OpenFootballArchiveBatch } from "../utils/d1-openfootball-archive";
import { isGlobalG3ImportCronSlot, runD1ScheduledGlobalG3OddsPapiStep } from "../utils/d1-global-g3-oddspapi-scheduler";
import { runD1ScheduledGlobalG3OddsApiIoStep } from "../utils/d1-global-g3-oddsapiio-scheduler";
import { runD1ScheduledGlobalG3ApiFootballOddsHistoryStep } from "../utils/d1-global-apifootball-odds-history-scheduler";
import { runD1ScheduledGlobalPropLineOddsStep } from "../utils/d1-global-propline-scheduler";
import { isGlobalFootyNomadFixtureRefreshSlot, runD1ScheduledGlobalFootyNomadFixtureStep } from "../utils/d1-global-footynomad-fixture-scheduler";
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

    // Run the API-Football seven-day GLOBAL history backfill independently of
    // other cron tasks, including cron branches that return early. The worker
    // checks the owner target cache first and only calls /status or /odds when
    // there are unprocessed verified G3 targets in the provider retention window.
    if (event.controller.cron !== EUROPEAN_ARCHIVE_CRON) {
      const apiFootballG3Task = runD1ScheduledGlobalG3ApiFootballOddsHistoryStep(event.env)
        .then(progress => {
          console.log("[moneyball-global-g3-apifootball-history]", JSON.stringify(progress));
        })
        .catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : "API_FOOTBALL_G3_SCHEDULED_STEP_FAILED";
          console.error("[moneyball-global-g3-apifootball-history] failed", reason.slice(0, 180));
        });
      event.context.waitUntil(apiFootballG3Task);
    }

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

    // Start the bounded GLOBAL live-odds refresh independently of result sync.
    // The full result pipeline can take several minutes; making it a prerequisite
    // caused the fresh GLOBAL quote poll to miss its half-hour slot. waitUntil
    // keeps the odds request alive while result reconciliation runs in parallel.
    const globalOddsCronSlot = isGlobalG3ImportCronSlot(event.controller.scheduledTime);
    if (globalOddsCronSlot) {
      const globalOddsTask = (async () => {
        // Refresh the seven-day no-key GLOBAL fixture window before asking the
        // odds provider. This stays independent of API-Football cooldown/quota.
        if (isGlobalFootyNomadFixtureRefreshSlot(event.controller.scheduledTime)) {
          const fixtureProgress = await runD1ScheduledGlobalFootyNomadFixtureStep(
            event.env,
            event.controller.scheduledTime,
          );
          console.log("[moneyball-global-footynomad-fixtures-scheduled]", JSON.stringify(fixtureProgress));
        }
        const progress = await runD1ScheduledGlobalPropLineOddsStep(
          event.env,
          event.controller.scheduledTime,
        );
        console.log("[moneyball-global-propline-scheduled]", JSON.stringify(progress));
      })().catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : "GLOBAL_ODDS_SCHEDULE_FAILED";
        console.error("[moneyball-global-odds-scheduled] failed", reason.slice(0, 180));
      });
      event.context.waitUntil(globalOddsTask);
    }

    await handleD1ScheduledResults(event.controller, event.env);

    // G3 historical imports remain sequential after result sync. They are
    // quota-limited and independent of the current GLOBAL live-odds refresh.
    if (globalOddsCronSlot) {
      const oddsApiIoProgress = await runD1ScheduledGlobalG3OddsApiIoStep(event.env);
      console.log("[moneyball-global-g3-oddsapiio-scheduled]", JSON.stringify(oddsApiIoProgress));
      const oddsPapiProgress = await runD1ScheduledGlobalG3OddsPapiStep(event.env);
      console.log("[moneyball-global-g3-oddspapi-scheduled]", JSON.stringify(oddsPapiProgress));
    }
  });
});
