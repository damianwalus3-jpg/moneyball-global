import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { runD1EuropeanArchiveBacktest } from "../../../../utils/d1-poisson-archive-backtest";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const result = await runD1EuropeanArchiveBacktest(db, user.id, new Date(), { includeHistoryDepth: true });
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const stageMatch = detail.match(/^EUROPEAN_ARCHIVE_STAGE_FAILED:([a-z_]+):/);
    const diagnosticStage = stageMatch?.[1] ?? "backtest";
    const diagnosticCode = detail.match(/(?:SQLITE_[A-Z_]+|D1_[A-Z_]+)/)?.[0] ?? "UNCLASSIFIED";
    const diagnosticHint = detail.match(
      /(?:no such (?:column|table|index|function)[^|]{0,160}|ambiguous column name[^|]{0,160}|syntax error[^|]{0,160}|too many SQL variables|database is locked|database or disk is full|no such collation sequence[^|]{0,160}|D1 DB is overloaded[^|]{0,200}|Too many requests queued[^|]{0,160}|Requests queued for too long[^|]{0,160}|Too many API requests by single Worker invocation[^|]{0,160}|isolate exceeded its memory limit[^|]{0,160}|exceeded its CPU time limit[^|]{0,160}|query result exceeded[^|]{0,160}|daily row read limit[^|]{0,160}|Network connection lost[^|]{0,160}|Replica disconnected from primary[^|]{0,160}|Cannot resolve D1 DB[^|]{0,160})/i,
    )?.[0] ?? (diagnosticCode === "UNCLASSIFIED"
      ? detail.slice(0, 500)
      : detail.replace(/^EUROPEAN_ARCHIVE_STAGE_FAILED:[a-z_]+:/, "").slice(0, 500));
    console.error("[MONEYBALL_EUROPEAN_ARCHIVE_BACKTEST_FAILED]", {
      diagnostic_stage: diagnosticStage,
      diagnostic_code: diagnosticCode,
      diagnostic_hint: diagnosticHint,
      detail: detail.slice(0, 1600),
      stack: error instanceof Error ? error.stack : null,
    });
    return jsonResponse({
      ok: false,
      error: "EUROPEAN_ARCHIVE_BACKTEST_FAILED",
      diagnostic_stage: diagnosticStage,
      diagnostic_code: diagnosticCode,
      diagnostic_hint: diagnosticHint,
      message: "Backtest D1 nie powiódł się na etapie " + diagnosticStage + " (" + diagnosticCode + ")." + (diagnosticHint === "Sprawdź szczegóły w logach Cloudflare." ? "" : " " + diagnosticHint),
    }, 500);
  }
});
