import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { probeD1ScanShard } from "../../../../utils/d1-scan-preflight";
import {
  classifyD1ApiFootballCooldownReadError,
  getSafeD1ApiFootballCooldownErrorDetail,
} from "../../../../utils/d1-api-football-circuit-breaker";
import { withD1PreflightReadRetry } from "../../../../utils/d1-preflight-read-retry";

const unavailableShard = {
  binding_present: false,
  query_ok: false,
  error_code: "WORKER_ENV_UNAVAILABLE",
};

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) {
    return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  }

  const env = getD1Environment(request);
  if (!env) {
    return jsonResponse({
      ok: true,
      ready: false,
      authenticated: false,
      session_status: "worker_environment_unavailable",
      diagnostic_stage: "worker_environment",
      diagnostic_code: "WORKER_ENV_UNAVAILABLE",
      databases: {
        main: unavailableShard,
        predictions_a: unavailableShard,
        predictions_b: unavailableShard,
        odds: unavailableShard,
      },
      no_provider_calls: true,
      no_writes: true,
      checked_at: new Date().toISOString(),
    });
  }

  let authenticated = false;
  let sessionStatus: "authenticated" | "unauthenticated" | "unavailable" | "binding_missing" =
    env.DB ? "unauthenticated" : "binding_missing";
  let sessionErrorCode: string | null = null;
  let sessionDetail: string | null = null;

  if (env.DB) {
    try {
      const user = await withD1PreflightReadRetry(() => getSessionUser(env.DB!, request));
      authenticated = Boolean(user);
      sessionStatus = authenticated ? "authenticated" : "unauthenticated";
    } catch (error) {
      sessionStatus = "unavailable";
      sessionErrorCode = classifyD1ApiFootballCooldownReadError(error);
      sessionDetail = getSafeD1ApiFootballCooldownErrorDetail(error) || "no_safe_error_detail";
    }
  }

  const [main, predictionsA, predictionsB, odds] = await Promise.all([
    probeD1ScanShard(env.DB),
    probeD1ScanShard(env.PREDICTIONS_A),
    probeD1ScanShard(env.PREDICTIONS_B),
    probeD1ScanShard(env.ODDS),
  ]);

  const databases = {
    main,
    predictions_a: predictionsA,
    predictions_b: predictionsB,
    odds,
  };
  const databasesReady = Object.values(databases).every((item) =>
    item.binding_present && item.query_ok,
  );
  const ready = authenticated && databasesReady;

  return jsonResponse({
    ok: true,
    ready,
    authenticated,
    session_status: sessionStatus,
    session_error_code: sessionErrorCode,
    session_detail: sessionDetail,
    databases,
    diagnostic_stage: ready ? "complete" : !authenticated ? "session_lookup" : "database_ping",
    diagnostic_code: ready
      ? null
      : sessionErrorCode ??
        Object.values(databases).find((item) => !item.query_ok)?.error_code ??
        "D1_NOT_READY",
    checked_at: new Date().toISOString(),
    no_provider_calls: true,
    no_writes: true,
  });
});
