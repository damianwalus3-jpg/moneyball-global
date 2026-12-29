import { definePlugin } from "nitro";
import { handleD1ScheduledResults, type D1ScheduledController } from "../utils/d1-scheduled-results-handler";
import { handleD1HighlightlyScheduledResults } from "../utils/d1-highlightly-results-sync";
import { EUROPEAN_ARCHIVE_CRON, runD1EuropeanArchiveBatch } from "../utils/d1-european-season-archive";
import { isOpenFootballArchiveCronEnabled, runD1OpenFootballArchiveBatch } from "../utils/d1-openfootball-archive";
import { runD1GlobalPublicResultsDatasetBatch } from "../utils/d1-global-public-results-dataset";
import { runD1OpenMatchdayGlobalBatch } from "../utils/d1-global-open-matchday";
import { isGlobalG3ImportCronSlot, runD1ScheduledGlobalG3OddsPapiStep } from "../utils/d1-global-g3-oddspapi-scheduler";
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

function scheduleGlobalG3ApiFootballHistory(event: CloudflareScheduledHookPayload): void {
  // Call only after the current result/Highlightly/archive job has yielded its
  // API work. The importer also checks the durable shared circuit breaker.
  const task = runD1ScheduledGlobalG3ApiFootballOddsHistoryStep(event.env)
    .then(progress => {
      console.log("[moneyball-global-g3-apifootball-history]", JSON.stringify(progress));
    })
    .catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : "API_FOOTBALL_G3_SCHEDULED_STEP_FAILED";
      console.error("[moneyball-global-g3-apifootball-history] failed", reason.slice(0, 180));
    });
  event.context.waitUntil(task);
}

export default definePlugin((nitroApp) => {
  console.log("[moneyball-d1-results-sync] Nitro cloudflare:scheduled hook registered");
  nitroApp.hooks.hook("cloudflare:scheduled", async (payload) => {
    const event = payload as unknown as CloudflareScheduledHookPayload;

    if (event.controller.cron === EUROPEAN_ARCHIVE_CRON) {
      try {
        const summary = await runD1EuropeanArchiveBatch(event.env);
        console.log("[moneyball-european-season-archive]", JSON.stringify(summary));
      } finally {
        // A failed archive batch must not starve the independent GLOBAL odds-history importer.
        scheduleGlobalG3ApiFootballHistory(event);
      }
      return;
    }
    if (event.controller.cron === "10,25,40,55 * * * *") {
      try {
        // Open-Matchday is a separate no-key GLOBAL source. It runs even when
        // the optional OpenFootball source is disabled.
        try {
          const openMatchday = await runD1OpenMatchdayGlobalBatch(event.env);
          console.log("[moneyball-global-open-matchday]", JSON.stringify(openMatchday));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "OPEN_MATCHDAY_GLOBAL_IMPORT_FAILED";
          console.error("[moneyball-global-open-matchday] failed", reason.slice(0, 180));
        }
        if (!isOpenFootballArchiveCronEnabled(event.env)) {
          console.log("[moneyball-openfootball-archive] scheduled import disabled; set OPENFOOTBALL_ARCHIVE_ENABLED=true to opt in");
          return;
        }
        const summary = await runD1OpenFootballArchiveBatch(event.env);
        console.log("[moneyball-openfootball-archive]", JSON.stringify(summary));
        // One bounded, no-key CC BY 4.0 GLOBAL results CSV is imported per slot.
        // It writes only the separate public-results table; no bookmaker odds or
        // owner-verified G3 rows are touched.
        try {
          const publicResults = await runD1GlobalPublicResultsDatasetBatch(event.env);
          console.log("[moneyball-global-public-results-dataset]", JSON.stringify(publicResults));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "GLOBAL_PUBLIC_RESULTS_IMPORT_FAILED";
          console.error("[moneyball-global-public-results-dataset] failed", reason.slice(0, 180));
        }
      } finally {
        // Run even when this optional archive is disabled or fails.
        scheduleGlobalG3ApiFootballHistory(event);
      }
      return;
    }
    if (event.controller.cron === "15,45 * * * *") {
      try {
        await handleD1HighlightlyScheduledResults(event.controller, event.env);
      } finally {
        // Highlightly is an independent result source; its failure must not block G3 odds history.
        scheduleGlobalG3ApiFootballHistory(event);
      }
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

    try {
      await handleD1ScheduledResults(event.controller, event.env);
    } finally {
      // Always release the independent G3 importer after result-sync work settles,
      // including when reconciliation throws or exits with a provider error.
      scheduleGlobalG3ApiFootballHistory(event);
    }

    // G3 historical imports remain sequential after result sync. They are
    // quota-limited and independent of the current GLOBAL live-odds refresh.
    if (globalOddsCronSlot) {
      const oddsPapiProgress = await runD1ScheduledGlobalG3OddsPapiStep(event.env);
      console.log("[moneyball-global-g3-oddspapi-scheduled]", JSON.stringify(oddsPapiProgress));
    }
  });
});
