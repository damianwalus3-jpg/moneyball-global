import { definePlugin } from "nitro";
import { handleD1ScheduledResults, type D1ScheduledController } from "../utils/d1-scheduled-results-handler";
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
    await handleD1ScheduledResults(event.controller, event.env);
  });
});
