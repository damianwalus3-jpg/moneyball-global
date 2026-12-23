import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const serverDir = path.resolve(".output/server");
const configPath = path.join(serverDir, "wrangler.json");
if (!existsSync(configPath)) {
  throw new Error("Generated Nitro Wrangler config is missing: " + configPath);
}

const config = JSON.parse(readFileSync(configPath, "utf8"));
const crons = config.triggers?.crons ?? [];
const expectedCron = "*/30 * * * *";
const highlightlyCron = "15,45 * * * *";
const archiveCron = "5,20,35,50 * * * *";
const openFootballArchiveCron = "10,25,40,55 * * * *";
if (!crons.includes(expectedCron)) {
  throw new Error("Generated Worker is missing the expected Cron Trigger " + expectedCron + "; found: " + JSON.stringify(crons));
}
if (!crons.includes(highlightlyCron)) {
  throw new Error("Generated Worker is missing the Highlightly results Cron Trigger " + highlightlyCron + "; found: " + JSON.stringify(crons));
}
if (!crons.includes(archiveCron)) {
  throw new Error("Generated Worker is missing the European archive Cron Trigger " + archiveCron + "; found: " + JSON.stringify(crons));
}
if (!crons.includes(openFootballArchiveCron)) {
  throw new Error("Generated Worker is missing the OpenFootball archive Cron Trigger " + openFootballArchiveCron + "; found: " + JSON.stringify(crons));
}

const main = String(config.main ?? "");
if (!main) throw new Error("Generated Wrangler config has no main entry");
const mainCandidates = [path.resolve(serverDir, main), path.resolve(main)];
const mainPath = mainCandidates.find((candidate) => existsSync(candidate));
if (!mainPath) throw new Error("Generated Worker main entry does not exist: " + main);

function collectJavaScriptFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectJavaScriptFiles(fullPath));
    else if (/\.(?:mjs|cjs|js)$/.test(entry.name)) files.push(fullPath);
  }
  return files;
}

const jsFiles = collectJavaScriptFiles(serverDir);
const sources = jsFiles.map((file) => readFileSync(file, "utf8"));
const combined = sources.join("\n");
const mainSource = readFileSync(mainPath, "utf8");
if (!mainSource.includes("scheduled")) {
  throw new Error("Generated Worker main entry does not expose a scheduled handler");
}
for (const marker of [
  "cloudflare:scheduled",
  "Nitro cloudflare:scheduled hook registered",
  "moneyball-d1-results-sync",
  "D1_SCHEDULER_START_RECORD_FAILED",
  "moneyball_result_sync_runs",
  "moneyball_highlightly_sync_runs",
  "moneyball-highlightly-results-sync",
  "moneyball-european-season-archive",
  "runD1EuropeanArchiveBatch",
  "moneyball-openfootball-archive",
  "runD1OpenFootballArchiveBatch",
  "isOpenFootballArchiveCronEnabled",
  "moneyball-global-openmatchday-archive",
  "runD1GlobalOpenMatchdayArchiveBatch",
  "parseOpenMatchdayCsv",
  "mb_global_openmatchday_fixtures",
  "HIGHLIGHTLY_API_KEY",
  "FootyNomad",
  "ESPN",
]) {
  if (!combined.includes(marker)) {
    throw new Error("Generated Worker bundle is missing scheduled result-sync marker: " + marker);
  }
}

console.log("PASS generated Cron Trigger: " + expectedCron);
console.log("PASS Highlightly results Cron Trigger: " + highlightlyCron);
console.log("PASS API-Football European archive Cron Trigger: " + archiveCron);
console.log("PASS OpenFootball and worldwide OpenMatchday archive share Cron Trigger: " + openFootballArchiveCron);
console.log("PASS Worker main entry contains scheduled handler: " + main);
console.log("PASS scheduled result-sync and European archive code markers are present in " + jsFiles.length + " bundle files");
