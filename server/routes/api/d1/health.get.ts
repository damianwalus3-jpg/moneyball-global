import { defineHandler } from "nitro";

interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

interface D1DatabaseBinding {
  prepare(query: string): D1Statement;
}

interface CloudflareRuntimeRequest extends Request {
  runtime?: {
    cloudflare?: {
      env?: {
        DB?: D1DatabaseBinding;
      };
    };
  };
}

function json(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Read-only readiness probe for the parallel Cloudflare D1 backend.
 * It deliberately returns no user data and does not change application traffic.
 */
export default defineHandler(async (event) => {
  const request = event.req as unknown as CloudflareRuntimeRequest;
  const db = request.runtime?.cloudflare?.env?.DB;

  if (!db) {
    return json(
      {
        ok: false,
        backend: "cloudflare-d1",
        code: "D1_BINDING_UNAVAILABLE",
        message: "Cloudflare D1 binding is not attached to this Worker deployment.",
      },
      503,
    );
  }

  try {
    const migration = await db
      .prepare("SELECT name FROM d1_migrations WHERE name = ? LIMIT 1")
      .bind("0001_initial.sql")
      .first<{ name: string }>();

    const tables = await db
      .prepare(
        "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
      )
      .first<{ count: number }>();

    const required = await db
      .prepare(
        "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('app_users','app_sessions','matches','predictions','coupons','coupon_legs','match_results','bankroll_transactions')",
      )
      .first<{ count: number }>();

    return json({
      ok: Boolean(migration) && Number(required?.count ?? 0) === 8,
      backend: "cloudflare-d1",
      database: "moneyball-global-db",
      region: "WEUR",
      schema: migration?.name ?? null,
      schema_ready: Boolean(migration) && Number(required?.count ?? 0) === 8,
      application_tables: Number(tables?.count ?? 0),
      required_tables: Number(required?.count ?? 0),
      mode: "parallel-readiness-only",
      production_cutover: false,
      user_data_migrated: false,
    }, Boolean(migration) && Number(required?.count ?? 0) === 8 ? 200 : 503);
  } catch {
    return json(
      {
        ok: false,
        backend: "cloudflare-d1",
        code: "D1_READINESS_QUERY_FAILED",
        message: "The D1 database is reachable but its readiness query failed.",
      },
      503,
    );
  }
});
