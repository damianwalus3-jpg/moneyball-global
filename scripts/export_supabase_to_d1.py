#!/usr/bin/env python3
"""Read-only, owner-preserving PostgreSQL export for the MONEYBALL free D1 shards.

Layout:
- core: app, fixtures, coupon/finance history and only predictions referenced by
  coupon legs or odds snapshots (required by the main database foreign keys).
- predictions_a / predictions_b: remaining predictions split deterministically
  by the first UUID hex digit; each shard includes the user, scan runs and
  fixtures required by its foreign keys.
- provider_odds: quote history in its own D1 database, exported in UUID-keyset
  batches so imports can be resumed across days.

The PostgreSQL transaction is READ ONLY. No Supabase auth secrets, passwords,
refresh tokens or sessions are exported.
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import os
import sys
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterable, NoReturn

import psycopg
from psycopg.rows import dict_row


APP_USER_COLUMNS = (
    "id", "email", "password_hash", "password_salt",
    "created_at", "updated_at", "disabled",
)

PREDICTION_COLUMNS = (
    "id","owner_id","match_id","model_version","market","selection",
    "probability","confidence","verdict","rationale","created_at","group_name",
    "odds","settlement_status","verified","note","data_source","data_coverage",
    "prediction_type","pick","selection_status","rejection_reason","result_status",
    "settled_at","notes","scan_run_id","stake","potential_return","profit_loss",
    "decision_status","source_class",
)

PROVIDER_ODDS_COLUMNS = (
    "id","owner_id","match_id","provider","provider_fixture_id","bookmaker","sport",
    "market_group_id","market_id","market_name","selection_id","selection_label",
    "selection_side","selection_line","selection_handicap","odds","suspended","phase",
    "price_timestamp","provider_polled_at","captured_at","raw_quote","mapped_market",
    "mapped_selection",
)

# Tables required by the main, operational database. Predictions are exported
# separately so the large historical table can be sharded below 500 MB/DB.
CORE_TABLES: list[tuple[str, tuple[str, ...]]] = [
    ("scan_runs", ("id","owner_id","scan_date","source","started_at","completed_at","status","matches_found","notes","created_at","matches_count")),
    ("matches", ("id","owner_id","scan_run_id","external_id","source","competition","country","gender","home_team","away_team","kickoff_at","status","created_at","updated_at","league","notes","kickoff_date")),
    # Coupon/odds-referenced picks must be loaded before their dependent rows.
    ("predictions", PREDICTION_COLUMNS),
    ("coupons", ("id","owner_id","scan_run_id","name","coupon_type","status","target_legs","combined_odds","stake","potential_return","created_at","settled_at","notes","batch_id","total_odds","combined_probability","source_class")),
    ("coupon_legs", ("id","owner_id","coupon_id","prediction_id","leg_number","odds","status","created_at","match_id","prediction_type","pick","probability","result_status")),
    ("match_results", ("id","owner_id","match_id","home_score","away_score","outcome_1x2","verified","source","finished_at","verified_at","created_at","home_goals","away_goals","settled_at","notes")),
    ("odds_snapshots", ("id","owner_id","prediction_id","bookmaker","odds","captured_at","source_url","match_id","odds_1","odds_x","odds_2","odds_1x","odds_x2","odds_12")),
    ("bankroll_transactions", ("id","owner_id","transaction_type","amount","balance_after","coupon_id","occurred_at","note","type")),
    ("moneyball_global_scan_runs", ("id","scan_date","source","status","matches_reported","fixtures_count","duplicates_removed","fetched_at","notes","created_at")),
    ("moneyball_global_fixture_feed", ("scan_date","external_id","source","competition","country","gender","home_team","away_team","kickoff_at","status","home_score","away_score","fetched_at","raw")),
    ("match_market_data", ("id","owner_id","match_id","source","provider_data","captured_at")),
    ("match_result_sources", ("id","match_id","source","external_match_id","source_status","home_score","away_score","source_url","fetched_at","raw")),
    ("mb_project_sources", ("id","source_name","role","enabled","coverage","access_notes","status","updated_at")),
    ("project_work_log", ("id","task_key","task_title","status","summary","changed_files","commit_sha","deployment_ref","test_results","blocker","created_at")),
    ("moneyball_tracker_categories", ("id","owner_id","category_key","display_name","description","category_group","sort_order","is_system","include_in_official_finance","created_at","is_active")),
    ("moneyball_tracker_category_aliases", ("id","source_table","source_value","category_id","created_at")),
    ("moneyball_tracker_source_audit", ("id","owner_id","entity_type","entity_id","previous_source_class","new_source_class","note","changed_by","changed_at")),
    ("moneyball_jackpot_entries", ("id","owner_id","sequence_no","coupon_id","title","notes","created_at")),
    ("moneyball_prediction_scan_state", ("owner_id","scan_date","cursor_kickoff_at","cursor_match_id","lease_token","lease_until","status","last_started_at","last_completed_at","next_scan_at","batches_completed","fixtures_processed","last_error","updated_at")),
    ("moneyball_reschedule_sync_state", ("singleton","last_checked_at")),
    ("moneyball_provider_cache", ("owner_id","cache_key","provider","payload","fetched_at","expires_at","refreshing_until","updated_at")),
]

# Keep one day's batch comfortably below D1 Free's 100,000 row-write ceiling,
# while leaving space for operational writes from the live application.
PROVIDER_ROWS_PER_BATCH = 20_000
ROWS_PER_SQL_INSERT = 80
D1_MAX_SQL_BYTES = 100_000
SQL_SAFETY_MARGIN_BYTES = 8_000
MAX_INSERT_SQL_BYTES = D1_MAX_SQL_BYTES - SQL_SAFETY_MARGIN_BYTES
# Wrangler sends a SQL file to the D1 API as a request. Keep every generated
# file small so a large history export never becomes one huge HTTP payload.
ROWS_PER_SQL_FILE = 250
PROVIDER_ROWS_PER_SQL_FILE = 250
SHARD_UUID_HEX = {
    "a": ["0", "2", "4", "6", "8", "a", "c", "e"],
    "b": ["1", "3", "5", "7", "9", "b", "d", "f"],
}


def fail(message: str) -> NoReturn:
    print(f"ERROR: {message}", file=sys.stderr)
    raise SystemExit(2)


def quote_ident(identifier: str) -> str:
    if not identifier.replace("_", "").isalnum():
        fail(f"Unsafe SQL identifier: {identifier!r}")
    return '"' + identifier.replace('"', '""') + '"'


def sql_literal(value: Any) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, Decimal):
        if not value.is_finite():
            fail("Non-finite Decimal in source data; refusing a lossy conversion.")
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            fail("Non-finite float in source data; refusing a lossy conversion.")
        return repr(value)
    if isinstance(value, (datetime, date)):
        return "'" + value.isoformat().replace("'", "''") + "'"
    if isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False, separators=(",", ":"), default=str)
    if isinstance(value, (bytes, bytearray, memoryview)):
        encoded = base64.b64encode(bytes(value)).decode("ascii")
        return "'" + encoded + "'"
    text = str(value)
    if "\x00" in text:
        fail("Source text contains NUL bytes, which SQLite cannot store.")
    return "'" + text.replace("'", "''") + "'"


def write_batch(handle, table: str, col_sql: str, columns: tuple[str, ...], rows: list[dict[str, Any]]) -> None:
    """Write bounded INSERT statements under D1's 100 KB statement limit."""
    prefix = "INSERT OR IGNORE INTO " + quote_ident(table) + " (" + col_sql + ") VALUES"
    prefix_bytes = len(prefix.encode("utf-8"))
    tuples: list[str] = []
    current_bytes = prefix_bytes

    for row in rows:
        values = ", ".join(sql_literal(row.get(column)) for column in columns)
        row_sql = "(" + values + ")"
        row_bytes = len(row_sql.encode("utf-8"))
        separator_bytes = 2 if tuples else 1  # comma/newline or space
        if prefix_bytes + row_bytes + 2 > MAX_INSERT_SQL_BYTES:
            fail(
                f"One {table} row needs {prefix_bytes + row_bytes + 2} SQL bytes; "
                f"D1 statement safety limit is {MAX_INSERT_SQL_BYTES}. "
                "Refusing to truncate or silently omit source data."
            )
        if tuples and current_bytes + separator_bytes + row_bytes + 2 > MAX_INSERT_SQL_BYTES:
            handle.write(prefix + "\n" + ",\n".join(tuples) + ";\n")
            tuples = []
            current_bytes = prefix_bytes
            separator_bytes = 1

        tuples.append(row_sql)
        current_bytes += separator_bytes + row_bytes

    if tuples:
        handle.write(prefix + "\n" + ",\n".join(tuples) + ";\n")


def write_inserts(
    output: Path,
    table: str,
    columns: tuple[str, ...],
    rows: Iterable[dict[str, Any]],
    *,
    chunk_size: int = ROWS_PER_SQL_INSERT,
    max_file_rows: int = ROWS_PER_SQL_FILE,
) -> int:
    """Write bounded, numbered SQL files; each can be safely replayed."""
    if chunk_size < 1 or max_file_rows < chunk_size:
        fail("SQL chunk sizes must be positive and max_file_rows >= chunk_size.")

    output.parent.mkdir(parents=True, exist_ok=True)
    total = 0
    file_index = 0
    file_rows = 0
    batch: list[dict[str, Any]] = []
    handle = None
    col_sql = ", ".join(quote_ident(c) for c in columns)

    def open_part():
        nonlocal file_index, file_rows, handle
        file_index += 1
        file_rows = 0
        path = output.with_name(f"{output.stem}.part{file_index:04d}{output.suffix}")
        handle = path.open("w", encoding="utf-8", newline="\n")
        handle.write("-- Generated from a read-only PostgreSQL snapshot.\n")
        handle.write(f"-- Table: {table}; part: {file_index}\n")
        return handle

    def flush_batch() -> None:
        nonlocal total, file_rows, batch, handle
        if not batch:
            return
        if handle is None:
            open_part()
        write_batch(handle, table, col_sql, columns, batch)
        count = len(batch)
        total += count
        file_rows += count
        batch = []
        if file_rows >= max_file_rows:
            handle.close()
            handle = None

    try:
        for row in rows:
            if handle is None:
                open_part()
            batch.append(row)
            if len(batch) >= chunk_size or file_rows + len(batch) >= max_file_rows:
                flush_batch()
        flush_batch()
    finally:
        if handle is not None:
            handle.close()

    return total


def source_owner_and_user(conn) -> tuple[str, dict[str, Any]]:
    owner_query = """
        SELECT DISTINCT owner_id::text AS owner_id
        FROM (
          SELECT owner_id FROM public.scan_runs
          UNION SELECT owner_id FROM public.matches
          UNION SELECT owner_id FROM public.predictions
          UNION SELECT owner_id FROM public.coupons
          UNION SELECT owner_id FROM public.coupon_legs
          UNION SELECT owner_id FROM public.match_results
          UNION SELECT owner_id FROM public.odds_snapshots
          UNION SELECT owner_id FROM public.bankroll_transactions
          UNION SELECT owner_id FROM public.match_market_data
          UNION SELECT owner_id FROM public.provider_odds
          UNION SELECT owner_id FROM public.moneyball_prediction_scan_state
          UNION SELECT owner_id FROM public.moneyball_provider_cache
          UNION SELECT owner_id FROM public.moneyball_tracker_source_audit
          UNION SELECT owner_id FROM public.moneyball_jackpot_entries
        ) owners
        WHERE owner_id IS NOT NULL
    """
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(owner_query)
        owners = [row["owner_id"] for row in cur.fetchall()]
        if len(owners) != 1:
            fail(f"Expected exactly one owner UUID across business tables; found {len(owners)}.")
        owner_id = owners[0]
        cur.execute(
            "SELECT id::text AS id, email, created_at FROM auth.users WHERE id = %s::uuid",
            (owner_id,),
        )
        user = cur.fetchone()
        if not user or not user.get("email"):
            fail("The source owner does not have a matching Auth user with an email.")
        return owner_id, user


def available_columns(conn, table: str) -> set[str]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = %s
            """,
            (table,),
        )
        return {row["column_name"] for row in cur.fetchall()}


def make_owner_row(owner_id: str, user: dict[str, Any]) -> dict[str, Any]:
    created = user["created_at"]
    return {
        "id": owner_id,
        "email": user["email"],
        # Password setup is only allowed after the imported source owner exists.
        "password_hash": "",
        "password_salt": "",
        "created_at": created,
        "updated_at": created,
        "disabled": 0,
    }


def export_owner_user(out_dir: Path, owner_id: str, user: dict[str, Any]) -> int:
    return write_inserts(out_dir / "app_users.sql", "app_users", APP_USER_COLUMNS, [make_owner_row(owner_id, user)])


def export_table(
    conn,
    out_dir: Path,
    table: str,
    columns: tuple[str, ...],
    *,
    owner_id: str | None,
    verify_ids: list[str] | None = None,
) -> int:
    actual = available_columns(conn, table)
    missing = [column for column in columns if column not in actual]
    if missing:
        fail(f"{table} is missing required source columns: {', '.join(missing)}")

    select_columns = ", ".join(quote_ident(column) for column in columns)
    params: list[Any] = []
    where = ""
    if "owner_id" in columns and owner_id is not None and table != "moneyball_tracker_categories":
        where = " WHERE owner_id = %s::uuid"
        params.append(owner_id)

    if table == "moneyball_reschedule_sync_state":
        order = " ORDER BY singleton"
    elif table == "moneyball_global_fixture_feed":
        order = " ORDER BY scan_date, external_id"
    elif table == "moneyball_tracker_categories":
        order = " ORDER BY owner_id NULLS FIRST, sort_order, id"
    elif table == "moneyball_prediction_scan_state":
        order = " ORDER BY scan_date"
    elif table == "moneyball_provider_cache":
        order = " ORDER BY cache_key"
    else:
        order = " ORDER BY " + quote_ident("id") if "id" in columns else ""

    query = f"SELECT {select_columns} FROM public.{quote_ident(table)}{where}{order}"
    count = 0

    with conn.cursor(name=f"d1_export_{table}", row_factory=dict_row) as cur:
        cur.itersize = 500
        cur.execute(query, params)

        def rows():
            nonlocal count
            for row in cur:
                if table == "moneyball_prediction_scan_state":
                    # Never revive an in-flight lease created by the old worker.
                    row["lease_token"] = None
                    row["lease_until"] = None
                    row["status"] = "idle"
                if table == "moneyball_reschedule_sync_state":
                    row["singleton"] = 1 if row["singleton"] else 0
                count += 1
                if verify_ids is not None and "id" in row:
                    verify_ids.append(str(row["id"]))
                yield row

        write_inserts(
            out_dir / f"{table}.sql",
            table,
            columns,
            rows(),
            max_file_rows=PROVIDER_ROWS_PER_SQL_FILE if table == "provider_odds" else ROWS_PER_SQL_FILE,
        )
    return count


def count_value(row: Any) -> int:
    """Read COUNT(*) from either psycopg tuple rows or dict_row mappings."""
    if isinstance(row, dict):
        return int(row["count"])
    return int(row[0])


def count_source_table(conn, table: str, columns: tuple[str, ...], owner_id: str) -> int:
    """Count exactly the rows export_table would include, without exporting them."""
    actual = available_columns(conn, table)
    missing = [column for column in columns if column not in actual]
    if missing:
        fail(f"{table} is missing required source columns: {', '.join(missing)}")

    params: list[Any] = []
    where = ""
    if "owner_id" in columns and table != "moneyball_tracker_categories":
        where = " WHERE owner_id = %s::uuid"
        params.append(owner_id)

    with conn.cursor() as cur:
        cur.execute(f"SELECT COUNT(*) FROM public.{quote_ident(table)}{where}", params)
        row = cur.fetchone()
    return count_value(row)


def source_ids_for_table(conn, table: str, columns: tuple[str, ...], owner_id: str) -> list[str]:
    """Read the exact source primary-key set included by export_table."""
    if "id" not in columns:
        return []
    actual = available_columns(conn, table)
    missing = [column for column in columns if column not in actual]
    if missing:
        fail(f"{table} is missing required source columns: {', '.join(missing)}")
    params: list[Any] = []
    where = ""
    if "owner_id" in columns and table != "moneyball_tracker_categories":
        where = " WHERE owner_id = %s::uuid"
        params.append(owner_id)
    with conn.cursor() as cur:
        cur.execute(f"SELECT id FROM public.{quote_ident(table)}{where} ORDER BY id", params)
        return [str(row["id"] if isinstance(row, dict) else row[0]) for row in cur.fetchall()]


def core_prediction_ids(conn, owner_id: str) -> list[str]:
    """Read the exact coupon/odds-linked source prediction keys."""
    referenced = """(
      EXISTS (SELECT 1 FROM public.coupon_legs cl WHERE cl.prediction_id = p.id)
      OR EXISTS (SELECT 1 FROM public.odds_snapshots os WHERE os.prediction_id = p.id)
    )"""
    with conn.cursor() as cur:
        cur.execute(
            "SELECT p.id FROM public.predictions p "
            "WHERE p.owner_id = %s::uuid AND " + referenced + " ORDER BY p.id",
            (owner_id,),
        )
        return [str(row["id"] if isinstance(row, dict) else row[0]) for row in cur.fetchall()]


def count_core_predictions(conn, owner_id: str) -> int:
    """Count coupon/odds-referenced picks retained in the operational database."""
    return len(core_prediction_ids(conn, owner_id))


def export_predictions(
    conn,
    out_dir: Path,
    owner_id: str,
    *,
    shard: str | None,
    coupon_linked_only: bool = False,
    verify_ids: list[str] | None = None,
) -> int:
    actual = available_columns(conn, "predictions")
    missing = [column for column in PREDICTION_COLUMNS if column not in actual]
    if missing:
        fail("predictions is missing columns: " + ", ".join(missing))

    select_columns = ", ".join("p." + quote_ident(column) for column in PREDICTION_COLUMNS)
    where_parts = ["p.owner_id = %s::uuid"]
    params: list[Any] = [owner_id]

    referenced = """(
      EXISTS (SELECT 1 FROM public.coupon_legs cl WHERE cl.prediction_id = p.id)
      OR EXISTS (SELECT 1 FROM public.odds_snapshots os WHERE os.prediction_id = p.id)
    )"""

    if coupon_linked_only:
        where_parts.append(referenced)
    else:
        where_parts.append("NOT " + referenced)
        if shard:
            where_parts.append("substr(lower(replace(p.id::text, '-', '')), 1, 1) = ANY(%s)")
            params.append(SHARD_UUID_HEX[shard])

    query = (
        "SELECT " + select_columns +
        " FROM public.predictions p WHERE " + " AND ".join(where_parts) +
        " ORDER BY p.id"
    )
    count = 0
    with conn.cursor(name=f"d1_export_predictions_{shard or 'core'}", row_factory=dict_row) as cur:
        cur.itersize = 500
        cur.execute(query, params)

        def rows():
            nonlocal count
            for row in cur:
                count += 1
                if verify_ids is not None:
                    verify_ids.append(str(row["id"]))
                yield row

        write_inserts(
            out_dir / "predictions.sql",
            "predictions",
            PREDICTION_COLUMNS,
            rows(),
            max_file_rows=ROWS_PER_SQL_FILE,
        )

    return count


def write_import_state(
    output: Path,
    dataset: str,
    last_id: str | None,
    imported: int,
    expected: int,
    status: str,
) -> None:
    now = datetime.now(timezone.utc).isoformat()
    sql = (
        "INSERT INTO moneyball_import_state "
        "(dataset,last_id,imported_rows,expected_rows,status,updated_at) VALUES ("
        + ", ".join(sql_literal(value) for value in (dataset,last_id,imported,expected,status,now))
        + ") ON CONFLICT(dataset) DO UPDATE SET "
        "last_id=excluded.last_id, imported_rows=excluded.imported_rows, "
        "expected_rows=excluded.expected_rows, status=excluded.status, updated_at=excluded.updated_at;\n"
    )
    (output.parent / f"{dataset}_state.sql").write_text(sql, encoding="utf-8")


def write_verification_sql(
    out_dir: Path,
    expected: dict[str, int],
    verify_ids: dict[str, list[str]] | None = None,
    *,
    owner_id: str | None = None,
) -> dict[str, int]:
    """Generate exact source-key checks plus exact counts for keyless tables.

    D1 can already contain valid rows that are not in the Supabase export. A
    whole-table COUNT(*) comparison incorrectly treats those rows as an error.
    For tables with an id, verify every exported source ID exists (and remains
    attached to the original owner when the table is owner-scoped). Tables
    without an id retain exact count verification.
    """
    verify_ids = verify_ids or {}
    owner_scoped_tables = {
        table for table, columns in CORE_TABLES
        if "owner_id" in columns and table != "moneyball_tracker_categories"
    } | {"provider_odds"}
    expected_checks: dict[str, int] = {}
    count_columns: list[str] = []
    verify_dir = out_dir / "verify_ids"
    verify_dir.mkdir(parents=True, exist_ok=True)

    for table, count in expected.items():
        ids = verify_ids.get(table)
        if ids is not None:
            if not ids:
                key = f"{table}__ids_empty"
                alias = key + "__count"
                predicate = "0"
                if table in owner_scoped_tables:
                    if not owner_id:
                        fail("Owner ID is required for owner-scoped source-key verification.")
                    predicate = "owner_id = " + sql_literal(owner_id) + " AND 0"
                sql = (
                    "SELECT COUNT(*) AS " + quote_ident(alias) + " FROM "
                    + quote_ident(table) + " WHERE " + predicate + ";\\n"
                )
                (verify_dir / f"{table}.empty.sql").write_text(sql, encoding="utf-8")
                expected_checks[key] = 0
            for offset in range(0, len(ids), 250):
                chunk = ids[offset : offset + 250]
                chunk_number = offset // 250 + 1
                key = f"{table}__ids_{chunk_number:04d}"
                alias = key + "__count"
                id_values = ", ".join(sql_literal(value) for value in chunk)
                predicates = [f"id IN ({id_values})"]
                if table in owner_scoped_tables:
                    if not owner_id:
                        fail("Owner ID is required for owner-scoped source-key verification.")
                    predicates.append("owner_id = " + sql_literal(owner_id))
                sql = (
                    "SELECT COUNT(*) AS " + quote_ident(alias) + " FROM "
                    + quote_ident(table) + " WHERE " + " AND ".join(predicates) + ";\n"
                )
                (verify_dir / f"{table}.{chunk_number:04d}.sql").write_text(sql, encoding="utf-8")
                expected_checks[key] = len(chunk)
        else:
            predicates = []
            if table in owner_scoped_tables:
                if not owner_id:
                    fail("Owner ID is required for owner-scoped count verification.")
                predicates.append("owner_id = " + sql_literal(owner_id))
            where = " WHERE " + " AND ".join(predicates) if predicates else ""
            count_columns.append(
                "(SELECT COUNT(*) FROM " + quote_ident(table) + where + ") AS "
                + quote_ident(table + "__count")
            )
            expected_checks[table] = int(count)

    if count_columns:
        content = "SELECT " + ",\n       ".join(count_columns) + ";\n"
    else:
        content = "SELECT 1 AS __verification_dummy;\n"
    (out_dir / "verify.sql").write_text(content, encoding="utf-8")
    return expected_checks


def open_source():
    database_url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not database_url or "://" not in database_url:
        fail("SUPABASE_DB_URL GitHub Actions secret is missing or is not a PostgreSQL connection URI.")
    try:
        conn = psycopg.connect(
            database_url,
            sslmode="require",
            connect_timeout=20,
            row_factory=dict_row,
        )
    except Exception as exc:
        fail(f"Could not connect to source PostgreSQL ({type(exc).__name__}); connection details were not printed.")
    return conn


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--phase",
        choices=("core", "verify_core", "predictions_a", "predictions_b", "provider_odds"),
        required=True,
    )
    parser.add_argument("--provider-after-id", default="")
    parser.add_argument("--provider-imported-before", type=int, default=0)
    parser.add_argument("--provider-expected-rows", type=int, default=0)
    parser.add_argument("--include-odds-dependencies", action="store_true")
    parser.add_argument("--out-dir", type=Path, default=Path("d1-import"))
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, Any] = {
        "phase": args.phase,
        "shard": args.phase[-1] if args.phase in ("predictions_a", "predictions_b") else None,
        "tables": {},
        "rows_written_to_sql": 0,
        "source_changed": False,
    }
    verify_ids: dict[str, list[str]] = {}

    conn = open_source()
    with conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            cur.execute("SET LOCAL statement_timeout = '10min'")

        owner_id, user = source_owner_and_user(conn)

        def add_table(table: str, count: int) -> None:
            manifest["tables"][table] = count
            manifest["rows_written_to_sql"] += count
            print(f"Exported {table}: {count} rows")

        if args.phase in ("core", "verify_core"):
            verify_ids["app_users"] = [owner_id]
            if args.phase == "core":
                add_table("app_users", export_owner_user(args.out_dir, owner_id, user))
            else:
                # Verify the original owner key without exporting or writing a row.
                add_table("app_users", 1)

            for table, columns in CORE_TABLES:
                if args.phase == "verify_core":
                    if table == "predictions":
                        ids = core_prediction_ids(conn, owner_id)
                        verify_ids[table] = ids
                        count = len(ids)
                    elif "id" in columns:
                        ids = source_ids_for_table(conn, table, columns, owner_id)
                        verify_ids[table] = ids
                        count = len(ids)
                    else:
                        count = count_source_table(conn, table, columns, owner_id)
                elif table == "predictions":
                    ids = verify_ids.setdefault(table, [])
                    count = export_predictions(
                        conn, args.out_dir, owner_id, shard=None,
                        coupon_linked_only=True, verify_ids=ids,
                    )
                else:
                    ids = verify_ids.setdefault(table, []) if "id" in columns else None
                    count = export_table(
                        conn, args.out_dir, table, columns,
                        owner_id=owner_id, verify_ids=ids,
                    )
                add_table(table, count)

            if args.phase == "core" and manifest["rows_written_to_sql"] > 90_000:
                fail("Core import exceeds the 90,000-row daily safety ceiling.")

            write_import_state(
                args.out_dir / "core_state.sql",
                "core",
                None,
                manifest["rows_written_to_sql"],
                manifest["rows_written_to_sql"],
                "complete",
            )

        elif args.phase in ("predictions_a", "predictions_b"):
            shard = args.phase[-1]
            verify_ids["app_users"] = [owner_id]
            add_table("app_users", export_owner_user(args.out_dir, owner_id, user))
            for table in ("scan_runs", "matches"):
                columns = dict(CORE_TABLES)[table]
                ids = verify_ids.setdefault(table, [])
                add_table(table, export_table(
                    conn, args.out_dir, table, columns,
                    owner_id=owner_id, verify_ids=ids,
                ))

            prediction_ids = verify_ids.setdefault("predictions", [])
            add_table("predictions", export_predictions(
                conn, args.out_dir, owner_id, shard=shard, verify_ids=prediction_ids,
            ))
            write_import_state(
                args.out_dir / f"{args.phase}_state.sql",
                args.phase,
                None,
                manifest["rows_written_to_sql"],
                manifest["rows_written_to_sql"],
                "complete",
            )

        else:
            if args.provider_imported_before < 0:
                fail("provider-imported-before must be non-negative.")

            if args.include_odds_dependencies:
                verify_ids["app_users"] = [owner_id]
                add_table("app_users", export_owner_user(args.out_dir, owner_id, user))
                for table in ("scan_runs", "matches"):
                    columns = dict(CORE_TABLES)[table]
                    ids = verify_ids.setdefault(table, [])
                    add_table(table, export_table(
                        conn, args.out_dir, table, columns,
                        owner_id=owner_id, verify_ids=ids,
                    ))
                manifest["odds_dependencies"] = dict(manifest["tables"])

            provider_ids = verify_ids.setdefault("provider_odds", [])
            provider_count, last_id = export_table_with_cursor(
                conn,
                args.out_dir,
                "provider_odds",
                PROVIDER_ODDS_COLUMNS,
                owner_id=owner_id,
                batch_limit=PROVIDER_ROWS_PER_BATCH,
                after_id=args.provider_after_id or None,
                verify_ids=provider_ids,
            )
            with conn.cursor() as cur:
                # open_source() configures dict_row globally, so COUNT(*) must
                # be named and read through count_value() rather than row[0].
                cur.execute(
                    "SELECT COUNT(*) AS count FROM public.provider_odds WHERE owner_id = %s::uuid",
                    (owner_id,),
                )
                provider_total_actual = count_value(cur.fetchone())

            provider_total = args.provider_expected_rows or provider_total_actual
            if provider_total != provider_total_actual:
                fail("provider_odds row count changed during the multi-day export; stop before continuing.")

            imported_after = args.provider_imported_before + provider_count
            if imported_after > provider_total:
                fail("Provider-odds cursor exceeds the current source table row count.")
            if provider_count == 0 and imported_after < provider_total:
                fail("Provider-odds UUID cursor returned no rows before reaching the source total.")

            status = "complete" if imported_after >= provider_total else "in_progress"
            add_table("provider_odds", provider_count)
            manifest["provider_odds_last_id"] = last_id or args.provider_after_id or None
            manifest["provider_rows_before"] = args.provider_imported_before
            manifest["provider_rows_after"] = imported_after
            manifest["provider_source_total"] = provider_total
            manifest["provider_status"] = status

            write_import_state(
                args.out_dir / "provider_odds_state.sql",
                "provider_odds",
                last_id or args.provider_after_id or None,
                imported_after,
                provider_total,
                status,
            )
            if args.include_odds_dependencies:
                write_import_state(
                    args.out_dir / "odds_dependencies_state.sql",
                    "odds_dependencies",
                    None,
                    manifest["tables"]["app_users"] + manifest["tables"]["scan_runs"] + manifest["tables"]["matches"],
                    manifest["tables"]["app_users"] + manifest["tables"]["scan_runs"] + manifest["tables"]["matches"],
                    "complete",
                )
            print(f"Exported provider_odds: {provider_count} rows; progress {imported_after}/{provider_total}")

    manifest["verify_expected"] = write_verification_sql(
        args.out_dir, manifest["tables"], verify_ids, owner_id=owner_id,
    )
    manifest["verify_ids_tables"] = sorted(verify_ids)
    (args.out_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, default=str),
        encoding="utf-8",
    )
    print("Export complete. Source transaction was read-only; no Supabase data was changed.")
    print(json.dumps(manifest, indent=2, default=str))


def export_table_with_cursor(
    conn,
    out_dir: Path,
    table: str,
    columns: tuple[str, ...],
    *,
    owner_id: str,
    batch_limit: int,
    after_id: str | None,
    verify_ids: list[str] | None = None,
) -> tuple[int, str | None]:
    actual = available_columns(conn, table)
    missing = [column for column in columns if column not in actual]
    if missing:
        fail(f"{table} is missing columns: {', '.join(missing)}")

    select_columns = ", ".join(quote_ident(column) for column in columns)
    query = (
        "SELECT " + select_columns + " FROM public." + quote_ident(table) +
        " WHERE owner_id = %s::uuid" +
        (" AND id > %s::uuid" if after_id else "") +
        " ORDER BY id LIMIT %s"
    )
    params: list[Any] = [owner_id]
    if after_id:
        params.append(after_id)
    params.append(batch_limit)

    count = 0
    last_id: str | None = None
    with conn.cursor(name=f"d1_export_{table}_batch", row_factory=dict_row) as cur:
        cur.itersize = 500
        cur.execute(query, params)

        def rows():
            nonlocal count, last_id
            for row in cur:
                last_id = str(row["id"])
                count += 1
                if verify_ids is not None:
                    verify_ids.append(last_id)
                yield row

        write_inserts(out_dir / f"{table}.sql", table, columns, rows())

    return count, last_id


if __name__ == "__main__":
    main()
