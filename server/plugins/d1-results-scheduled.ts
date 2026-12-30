import { definePlugin } from "nitro";
import { handleD1ScheduledResults, type D1ScheduledController } from "../utils/d1-scheduled-results-handler";
import { handleD1HighlightlyScheduledResults } from "../utils/d1-highlightly-results-sync";
import { EUROPEAN_ARCHIVE_CRON, runD1EuropeanArchiveBatch } from "../utils/d1-european-season-archive";
import { isOpenFootballArchiveCronEnabled, runD1OpenFootballArchiveBatch } from "../utils/d1-openfootball-archive";
import { runD1GlobalPublicResultsDatasetBatch } from "../utils/d1-global-public-results-dataset";
import { runD1EuropeanPublicResultsDatasetBatch } from "../utils/d1-european-public-results-dataset";
import { runD1OpenMatchdayGlobalBatch } from "../utils/d1-open-matchday-global";
import { isGlobalG3ImportCronSlot, runD1ScheduledGlobalG3OddsPapiStep } from "../utils/d1-global-g3-oddspapi-scheduler";
import { runD1ScheduledGlobalG3ApiFootballOddsHistoryStep } from "../utils/d1-global-apifootball-odds-history-scheduler";
import {
  isGlobalG3OddsRelayCronSlot,
  runD1ScheduledGlobalG3OddsRelayStep,
} from "../utils/d1-global-g3-oddsrelay-scheduler";
import { runD1ScheduledGlobalPropLineOddsStep } from "../utils/d1-global-propline-scheduler";
import { runD1ScheduledEuropeanPropLineOddsStep } from "../utils/d1-european-propline-scheduler";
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
  // Run only after the current result/Highlightly/archive job has yielded its
  // API work. Historical OddsRelay gets the 00/30 UTC slot before the
  // independent API-Football odds step; both persist their own cursors.
  const task = (async () => {
    if (isGlobalG3OddsRelayCronSlot(event.controller.scheduledTime)) {
      const oddsRelay = await runD1ScheduledGlobalG3OddsRelayStep(
        event.env,
        event.controller.scheduledTime,
      );
      console.log("[moneyball-global-g3-oddsrelay-history]", JSON.stringify(oddsRelay));
    }
    const apiFootball = await runD1ScheduledGlobalG3ApiFootballOddsHistoryStep(event.env);
    console.log("[moneyball-global-g3-apifootball-history]", JSON.stringify(apiFootball));
  })().catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : "GLOBAL_G3_SCHEDULED_STEP_FAILED";
    console.error("[moneyball-global-g3-scheduled] failed", reason.slice(0, 180));
  });
  event.context.waitUntil(task);
}

export default definePlugin((nitroApp) => {
  console.log("[moneyball-d1-results-sync] Nitro cloudflare:scheduled hook registered");
  nitroApp.hooks.hook("cloudflare:scheduled", async (payload) => {
    const event = payload as unknown as CloudflareScheduledHookPayload;

    // One bounded, keyless EUROPA results file per minute. This isolated
    // trigger accelerates the 68-league archive without increasing GLOBAL
    // polling frequency or sharing its schedule with unrelated importers.
    if (event.controller.cron === "* * * * *") {
      try {
        const progress = await runD1EuropeanPublicResultsDatasetBatch(
          event.env,
          new Date(event.controller.scheduledTime),
        );
        console.log("[moneyball-european-public-results-fast-backfill]", JSON.stringify(progress));
      } catch (error) {
        const reason = error instanceof Error ? error.message : "EUROPEAN_PUBLIC_RESULTS_FAST_BACKFILL_FAILED";
        console.error("[moneyball-european-public-results-fast-backfill] failed", reason.slice(0, 180));
      }
      return;
    }
    if (event.controller.cron === EUROPEAN_ARCHIVE_CRON) {
      try {
        const summary = await runD1EuropeanArchiveBatch(event.env);
        console.log("[moneyball-european-season-archive]", JSON.stringify(summary));

        // OpenFootball remains optional. A disabled OpenFootball archive must
        // never return before the independent GLOBAL sources get their slot.
        if (isOpenFootballArchiveCronEnabled(event.env)) {
          try {
            const summary = await runD1OpenFootballArchiveBatch(event.env);
            console.log("[moneyball-openfootball-archive]", JSON.stringify(summary));
          } catch (error) {
            const reason = error instanceof Error ? error.message : "OPENFOOTBALL_ARCHIVE_FAILED";
            console.error("[moneyball-openfootball-archive] failed", reason.slice(0, 180));
          }
        } else {
          console.log("[moneyball-openfootball-archive] scheduled import disabled; GLOBAL independent feeds continue");
        }

        // One free, CC BY 4.0 EUROPA-only results CSV per cycle.
        // This isolated table is read only by EUROPA archive-history queries.
        try {
          const europeanPublicResults = await runD1EuropeanPublicResultsDatasetBatch(event.env);
          console.log("[moneyball-european-public-results-dataset]", JSON.stringify(europeanPublicResults));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "EUROPEAN_PUBLIC_RESULTS_IMPORT_FAILED";
          console.error("[moneyball-european-public-results-dataset] failed", reason.slice(0, 180));
        }

        // Import one bounded CC BY 4.0 results CSV. Its separate table is
        // read only by GLOBAL; it contributes no bookmaker quotes.
        try {
          const publicResults = await runD1GlobalPublicResultsDatasetBatch(event.env);
          console.log("[moneyball-global-public-results-dataset]", JSON.stringify(publicResults));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "GLOBAL_PUBLIC_RESULTS_IMPORT_FAILED";
          console.error("[moneyball-global-public-results-dataset] failed", reason.slice(0, 180));
        }

        // Private non-commercial Open-Matchday archive/feed: bounded to three
        // leagues per run. Named bookmaker 1X2 prices are embedded only when
        // the upstream file carries a fresh update_utc and explicit book name.
        try {
          const openMatchday = await runD1OpenMatchdayGlobalBatch(event.env);
          console.log("[moneyball-open-matchday-global]", JSON.stringify(openMatchday));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "OPEN_MATCHDAY_GLOBAL_FAILED";
          console.error("[moneyball-open-matchday-global] failed", reason.slice(0, 180));
        }
      } finally {
        // A failure in any archive/feed batch must not starve the independent GLOBAL odds-history importer.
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
        try {
          const progress = await runD1ScheduledGlobalPropLineOddsStep(
            event.env,
            event.controller.scheduledTime,
          );
          console.log("[moneyball-global-propline-scheduled]", JSON.stringify(progress));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "GLOBAL_PROPLINE_SCHEDULE_FAILED";
          console.error("[moneyball-global-propline-scheduled] failed", reason.slice(0, 180));
        }

        // Keep a full 250 ms gap between GLOBAL's last possible request and
        // EUROPA's /sports catalogue request so the shared API key stays below
        // four requests/second. One scope failing must not starve the other.
        await new Promise(resolve => setTimeout(resolve, 250));

        try {
          const europeanProgress = await runD1ScheduledEuropeanPropLineOddsStep(
            event.env,
            event.controller.scheduledTime,
          );
          console.log("[moneyball-europe-propline-scheduled]", JSON.stringify(europeanProgress));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "EUROPE_PROPLINE_SCHEDULE_FAILED";
          console.error("[moneyball-europe-propline-scheduled] failed", reason.slice(0, 180));
        }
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
