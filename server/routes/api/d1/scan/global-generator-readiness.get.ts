import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { readD1GlobalGeneratorReadiness } from "../../../../utils/d1-global-generator-readiness";
import { getReadinessDiagnosticCode } from "../../../../utils/d1-readiness-diagnostic";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const environment = getD1Environment(request);
  const db = environment?.DB;
  const oddsDb = environment?.ODDS;
  if (!db || !oddsDb) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const readiness = await readD1GlobalGeneratorReadiness(db, oddsDb, user.id);
    return jsonResponse({
      ok: true,
      diagnostic_only: true,
      provider_requests_made: false,
      ...readiness,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "GLOBAL_GENERATOR_READINESS_FAILED";
    const stagedCode = getReadinessDiagnosticCode(error);
    const archiveReadFailed = detail.startsWith("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:");
    const code = stagedCode !== "READINESS_QUERY_FAILED"
      ? stagedCode
      : archiveReadFailed
        ? detail.slice("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:".length).split(":")[0] || "D1_QUERY_FAILED"
        : "READINESS_QUERY_FAILED";
    return jsonResponse({
      ok: false,
      error: "GLOBAL_GENERATOR_READINESS_UNAVAILABLE",
      diagnostic_code: code,
      message: "Nie udało się odczytać kontroli GLOBAL (" + code + "). Generator pozostaje zablokowany; progi i zabezpieczenia nie zostały pominięte.",
    }, 503);
  }
});
