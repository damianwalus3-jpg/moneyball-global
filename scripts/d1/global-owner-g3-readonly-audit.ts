import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { D1DatabaseBinding, D1Result, D1Statement } from "../../server/utils/d1-auth";
import type { HistoricalMatchRow } from "../../server/utils/d1-prediction-engine";
import {
  buildGlobalOwnerG3Report,
  buildGlobalOwnerHistoryQuery,
  buildGlobalOwnerMarketQuoteQueries,
  buildGlobalOwnerMarketProbabilities,
  readGlobalOwnerArchiveHistoryForBenchmark,
  readGlobalOwnerMarketQuoteRows,
  GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
  type GlobalOwnerHistoryInput,
  type GlobalOwnerMarketQuoteRow,
} from "../../server/utils/d1-global-owner-history-benchmark";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const OUTPUT_PATH = resolve(process.env.G3_REPORT_PATH ?? "artifacts/global-owner-g3-report.json");

interface D1ApiResult {
  success?: boolean;
  results?: Record<string, unknown>[];
  meta?: {
    changes?: number;
    last_row_id?: number;
    duration?: number;
  };
}

interface D1ApiResponse {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: D1ApiResult[];
}

interface BoundQuery {
  sql: string;
  params: string[];
}

class CloudflareRestStatement implements D1Statement {
  private parameters: Array<string | number | null> = [];

  constructor(private readonly databaseId: string, private readonly sql: string) {}

  bind(...values: (string | number | null)[]): D1Statement {
    this.parameters = values;
    return this;
  }

  toQuery(): BoundQuery {
    return {
      sql: this.sql,
      params: this.parameters.map(value => value == null ? "" : String(value)),
    };
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }> {
    const results = await callD1(this.databaseId, this.toQuery());
    const first = results[0];
    if (!first || first.success !== true) throw new Error("D1_QUERY_FAILED");
    return { results: (first.results ?? []) as T[], success: true };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const result = await this.all<T>();
    return result.results[0] ?? null;
  }

  async run(): Promise<D1Result> {
    const results = await callD1(this.databaseId, this.toQuery());
    const first = results[0];
    if (!first || first.success !== true) throw new Error("D1_QUERY_FAILED");
    return {
      success: true,
      results: first.results ?? [],
      meta: first.meta,
    };
  }
}

class CloudflareRestDatabase implements D1DatabaseBinding {
  constructor(private readonly databaseId: string) {}

  prepare(sql: string): D1Statement {
    return new CloudflareRestStatement(this.databaseId, sql);
  }

  async batch(statements: D1Statement[]): Promise<D1Result[]> {
    const batch = statements.map(statement => {
      if (!(statement instanceof CloudflareRestStatement)) {
        throw new Error("D1_UNSUPPORTED_STATEMENT");
      }
      return statement.toQuery();
    });
    const results = await callD1(this.databaseId, { batch });
    if (results.length !== statements.length || results.some(item => item.success !== true)) {
      throw new Error("D1_BATCH_FAILED");
    }
    return results.map(item => ({
      success: true,
      results: item.results ?? [],
      meta: item.meta,
    }));
  }
}

async function callD1(
  databaseId: string,
  body: BoundQuery | { batch: BoundQuery[] },
): Promise<D1ApiResult[]> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !token) throw new Error("CLOUDFLARE_D1_CREDENTIALS_MISSING");

  const response = await fetch(
    "https://api.cloudflare.com/client/v4/accounts/" + accountId + "/d1/database/" + databaseId + "/query",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  if (!response.ok) throw new Error("CLOUDFLARE_D1_HTTP_" + response.status);

  const payload = await response.json() as D1ApiResponse;
  if (payload.success !== true || !Array.isArray(payload.result)) {
    const code = payload.errors?.[0]?.code;
    throw new Error("CLOUDFLARE_D1_API_ERROR" + (code ? "_" + code : ""));
  }
  return payload.result;
}

function productionDatabaseId(config: string, binding: "DB" | "ODDS"): string {
  const pattern = new RegExp(
    '"binding"\\s*:\\s*"' + binding + '"[\\s\\S]*?"database_id"\\s*:\\s*"([^"]+)"',
  );
  const id = config.match(pattern)?.[1];
  if (!id) throw new Error("WRANGLER_DATABASE_ID_NOT_FOUND");
  return id;
}

function sanitizedReport(report: ReturnType<typeof buildGlobalOwnerG3Report>) {
  return {
    gate: report.gate,
    owner_verified_history_fixtures: report.owner_verified_history_fixtures,
    duplicate_fixture_ids_removed: report.duplicate_fixture_ids_removed,
    development: report.development,
    validation: report.validation,
    untouched_holdout: report.untouched_holdout,
    market_implied_comparison: report.market_implied_comparison,
    policy: report.policy,
    source_rows_truncated: report.source_rows_truncated,
    shared_archive_history_rows_read: report.shared_archive_history_rows_read,
    shared_archive_history_duplicates_ignored: report.shared_archive_history_duplicates_ignored,
    production_coupon_gate: report.production_coupon_gate,
  };
}

async function writeReport(value: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, JSON.stringify(value, null, 2) + "\n", "utf8");
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

async function main(): Promise<void> {
  const wranglerConfig = await readFile(resolve("wrangler.jsonc"), "utf8");
  const mainDb = new CloudflareRestDatabase(productionDatabaseId(wranglerConfig, "DB"));
  const oddsDb = new CloudflareRestDatabase(productionDatabaseId(wranglerConfig, "ODDS"));

  // Never mix accounts. The workflow is useful only when one active D1 account
  // is present; otherwise it stops without exposing any owner identifiers.
  const activeUsers = await mainDb.prepare(
    "SELECT id FROM app_users WHERE disabled=0 ORDER BY created_at ASC,id ASC LIMIT 2",
  ).all<{ id: string }>();
  const userRows = activeUsers.results ?? [];

  if (userRows.length !== 1 || !userRows[0]?.id) {
    await writeReport({
      status: userRows.length === 0 ? "BLOCKED_NO_ACTIVE_ACCOUNT" : "BLOCKED_MULTIPLE_ACTIVE_ACCOUNTS",
      active_accounts_seen: userRows.length,
      diagnostic_only: true,
      provider_requests_made: false,
      production_coupon_gate: "NOT_APPROVED_REQUIRES_G3_AND_G4_AND_G6",
    });
    return;
  }

  const ownerId = userRows[0].id;
  const generatedAt = new Date().toISOString();
  const historyQuery = buildGlobalOwnerHistoryQuery(
    ownerId,
    HISTORY_START_AT,
    generatedAt,
    GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
  );
  const sourceResult = await mainDb.prepare(historyQuery.sql)
    .bind(...historyQuery.bindings)
    .all<GlobalOwnerHistoryInput>();
  const ownerRows = sourceResult.results ?? [];
  const sourceRowsTruncated = ownerRows.length >= GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT;

  const archiveRows: HistoricalMatchRow[] =
    await readGlobalOwnerArchiveHistoryForBenchmark(mainDb, ownerRows);
  const marketQueries = ownerRows.length
    ? buildGlobalOwnerMarketQuoteQueries(ownerId, ownerRows.map(row => String(row.id ?? "")))
    : [];
  const quoteRows: GlobalOwnerMarketQuoteRow[] =
    await readGlobalOwnerMarketQuoteRows(oddsDb, marketQueries);
  const marketEvidence = buildGlobalOwnerMarketProbabilities(quoteRows);

  const report = buildGlobalOwnerG3Report(ownerRows, {
    sourceRowsTruncated,
    archiveHistoryRows: archiveRows,
    marketProbabilitiesByFixture: marketEvidence.probabilitiesByFixture,
    marketCompleteTriplets: marketEvidence.complete_bookmaker_triplets,
  });

  await writeReport({
    status: "COMPLETE",
    generated_at: generatedAt,
    diagnostic_only: true,
    provider_requests_made: false,
    active_accounts_seen: 1,
    source_rows_fetched: ownerRows.length,
    source_rows_limit: GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
    source_rows_truncated: sourceRowsTruncated,
    shared_archive_history_rows_loaded: archiveRows.length,
    owner_market_quote_rows_read: quoteRows.length,
    owner_market_complete_bookmaker_triplets: marketEvidence.complete_bookmaker_triplets,
    owner_market_rejected_quote_rows: marketEvidence.rejected_quote_rows,
    report: sanitizedReport(report),
  });
}

main().catch(async error => {
  const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
  const safeCode = message.startsWith("CLOUDFLARE_D1_HTTP_")
    ? message
    : message.split(":")[0].slice(0, 80);
  await writeReport({
    status: "ERROR",
    error_code: safeCode,
    diagnostic_only: true,
    production_coupon_gate: "NOT_APPROVED_REQUIRES_G3_AND_G4_AND_G6",
  });
  process.exitCode = 1;
});
