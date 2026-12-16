#!/usr/bin/env python3
"""Read-only, owner-preserving PostgreSQL export for the MONEYBALL D1 rescue.

Core records are exported in foreign-key order (roughly 72k rows today).
The large provider_odds table is exported by stable UUID keyset batches of
40,000 rows. A cursor is kept in D1 after each verified batch.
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
from typing import Any, Iterable

import psycopg
from psycopg.rows import dict_row


CORE_TABLES: list[tuple[str, tuple[str, ...]]] = [
    ("scan_runs", ("id","owner_id","scan_date","source","started_at","completed_at","status","matches_found","notes","created_at","matches_count")),
    ("matches", ("id","owner_id","scan_run_id","external_id","source","competition","country","gender","home_team","away_team","kickoff_at","status","created_at","updated_at","league","notes","kickoff_date")),
    ("predictions", ("id","owner_id","match_id","model_version","market","selection","probability","confidence","verdict","rationale","created_at","group_name","odds","settlement_status","verified","note","data_source","data_coverage","prediction_type","pick","selection_status","rejection_reason","result_status","settled_at","notes","scan_run_id","stake","potential_return","profit_loss","decision_status","source_class")),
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
    # All system categories have owner_id NULL; export the whole registry.
    ("moneyball_tracker_categories", ("id","owner_id","category_key","display_name","description","category_group","sort_order","is_system","include_in_official_finance","created_at","is_active")),
    ("moneyball_tracker_category_aliases", ("id","source_table","source_value","category_id","created_at")),
    ("moneyball_tracker_source_audit", ("id","owner_id","entity_type","entity_id","previous_source_class","new_source_class","note","changed_by","changed_at")),
    ("moneyball_jackpot_entries", ("id","owner_id","sequence_no","coupon_id","title","notes","created_at")),
    ("moneyball_prediction_scan_state", ("owner_id","scan_date","cursor_kickoff_at","cursor_match_id","lease_token","lease_until","status","last_started_at","last_completed_at","next_scan_at","batches_completed","fixtures_processed","last_error","updated_at")),
    ("moneyball_reschedule_sync_state", ("singleton","last_checked_at")),
    ("moneyball_provider_cache", ("owner_id","cache_key","provider","payload","fetched_at","expires_at","refreshing_until","updated_at")),
]

PROVIDER_ODDS_COLUMNS = (
    "id","owner_id","match_id","provider","provider_fixture_id","bookmaker","sport",
    "market_group_id","market_id","market_name","selection_id","selection_label",
    "selection_side","selection_line","selection_handicap","odds","suspended","phase",
    "price_timestamp","provider_polled_at","captured_at","raw_quote","mapped_market",
    "mapped_selection",
)

ROWS_PER_SQL_INSERT = 80
PROVIDER_ROWS_PER_BATCH = 40_000


def fail(message: str) -> "NoReturn":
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


def write_inserts(
    output: Path,
    table: str,
    columns: tuple[str, ...],
    rows: Iterable[dict[str, Any]],
    *,
    chunk_size: int = ROWS_PER_SQL_INSERT,
) -> int:
    output.parent.mkdir(parents=True, exist_ok=True)
    total = 0
    batch: list[dict[str, Any]] = []
    with output.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write("-- Generated from a read-only PostgreSQL snapshot.\n")
        handle.write(f"-- Table: {table}\n")
        col_sql = ", ".join(quote_ident(c) for c in columns)
        for row in rows:
            batch.append(row)
            if len(batch) >= chunk_size:
                write_batch(handle, table, col_sql, columns, batch)
                total += len(batch)
                batch.clear()
        if batch:
            write_batch(handle, table, col_sql, columns, batch)
            total += len(batch)
    if total == 0:
        output.unlink(missing_ok=True)
    return total


def write_batch(handle, table: str, col_sql: str, columns: tuple[str, ...], rows: list[dict[str, Any]]) -> None:
    tuples = []
    for row in rows:
        values = ", ".join(sql_literal(row.get(column)) for column in columns)
        tuples.append("(" + values + ")")
    handle.write(
        "INSERT OR IGNORE INTO " + quote_ident(table) + " (" + col_sql + ") VALUES\n"
        + ",\n".join(tuples) + ";\n"
    )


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


def export_table(
    conn,
    out_dir: Path,
    table: str,
    columns: tuple[str, ...],
    *,
    owner_id: str | None,
    batch_limit: int | None = None,
    after_id: str | None = None,
) -> tuple[int, str | None]:
    actual = available_columns(conn, table)
    missing = [column for column in columns if column not in actual]
    if missing:
        fail(f"{table} is missing required source columns: {', '.join(missing)}")

    select_columns = ", ".join(quote_ident(column) for column in columns)
    where_parts: list[str] = []
    params: list[Any] = []
    if "owner_id" in columns and owner_id is not None and table != "moneyball_tracker_categories":
        where_parts.append("owner_id = %s::uuid")
        params.append(owner_id)
    if after_id:
        where_parts.append("id > %s::uuid")
        params.append(after_id)
    where = (" WHERE " + " AND ".join(where_parts)) if where_parts else ""

    if table == "moneyball_reschedule_sync_state":
        order = " ORDER BY singleton"
    elif table == "moneyball_global_fixture_feed":
        order = " ORDER BY scan_date, external_id"
    elif table == "moneyball_tracker_categories":
        order = " ORDER BY owner_id NULLS FIRST, sort_order, id"
    else:
        order = " ORDER BY " + quote_ident("id") if "id" in columns else ""

    limit_sql = ""
    if batch_limit is not None:
        limit_sql = " LIMIT %s"
        params.append(batch_limit)

    query = f"SELECT {select_columns} FROM public.{quote_ident(table)}{where}{order}{limit_sql}"
    target = out_dir / f"{table}.sql"

    count = 0
    last_id: str | None = None
    with conn.cursor(name=f"d1_export_{table}", row_factory=dict_row) as cur:
        cur.itersize = 500
        cur.execute(query, params)

        def rows():
            nonlocal count, last_id
            for row in cur:
                if "id" in row:
                    last_id = str(row["id"])
                # Lease tokens are process-local. Start each migrated scan
                # state as idle so old worker leases are never revived.
                if table == "moneyball_prediction_scan_state":
                    row["lease_token"] = None
                    row["lease_until"] = None
                    row["status"] = "idle"
                if table == "moneyball_reschedule_sync_state":
                    row["singleton"] = 1 if row["singleton"] else 0
                count += 1
                yield row

        write_inserts(target, table, columns, rows())
    return count, last_id


def write_import_state(output: Path, dataset: str, last_id: str | None, imported: int, expected: int, status: str) -> None:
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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=("core", "provider_odds"), required=True)
    parser.add_argument("--provider-after-id", default="")
    parser.add_argument("--provider-imported-before", type=int, default=0)
    parser.add_argument("--provider-expected-rows", type=int, default=0)
    parser.add_argument("--out-dir", type=Path, default=Path("d1-import"))
    args = parser.parse_args()

    database_url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not database_url or "://" not in database_url:
        fail("SUPABASE_DB_URL GitHub Actions secret is missing or is not a PostgreSQL connection URI.")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, Any] = {
        "phase": args.phase,
        "tables": {},
        "rows_written_to_sql": 0,
        "source_changed": False,
    }

    try:
        conn = psycopg.connect(
            database_url,
            sslmode="require",
            connect_timeout=20,
            row_factory=dict_row,
        )
    except Exception as exc:
        fail(f"Could not connect to source PostgreSQL ({type(exc).__name__}); connection details were not printed.")

    with conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            cur.execute("SET LOCAL statement_timeout = '10min'")
        owner_id, user = source_owner_and_user(conn)

        if args.phase == "core":
            # Never migrate Supabase password hashes or active auth sessions.
            # Preserve the source owner UUID so every owner_id FK remains valid.
            created = user["created_at"]
            user_row = {
                "id": owner_id,
                "email": user["email"],
                "password_hash": "",
                "password_salt": "",
                "created_at": created,
                "updated_at": created,
                "disabled": 0,
            }
            write_inserts(
                args.out_dir / "000_app_users.sql",
                "app_users",
                ("id","email","password_hash","password_salt","created_at","updated_at","disabled"),
                [user_row],
            )
            manifest["tables"]["app_users"] = 1
            manifest["rows_written_to_sql"] = 1

            for table, columns in CORE_TABLES:
                count, _ = export_table(conn, args.out_dir, table, columns, owner_id=owner_id)
                manifest["tables"][table] = count
                manifest["rows_written_to_sql"] += count
                print(f"Exported {table}: {count} rows")

            if manifest["rows_written_to_sql"] > 90_000:
                fail("Core import exceeds the 90,000-row daily safety ceiling; split it before writing to D1.")

            manifest["verify_expected"] = dict(manifest["tables"])
            write_import_state(
                args.out_dir / "core_state.sql",
                "core",
                None,
                manifest["rows_written_to_sql"],
                manifest["rows_written_to_sql"],
                "complete",
            )
        else:
            if args.provider_imported_before < 0:
                fail("provider-imported-before must be non-negative.")
            count, last_id = export_table(
                conn,
                args.out_dir,
                "provider_odds",
                PROVIDER_ODDS_COLUMNS,
                owner_id=owner_id,
                batch_limit=PROVIDER_ROWS_PER_BATCH,
                after_id=args.provider_after_id or None,
            )
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) FROM public.provider_odds WHERE owner_id = %s::uuid", (owner_id,))
                provider_total_actual = int(cur.fetchone()[0])

            provider_total = args.provider_expected_rows or provider_total_actual
            if provider_total != provider_total_actual:
                fail(
                    "The provider_odds source row count changed during the multi-day export. "
                    "Stop and review the D1 import cursor before continuing."
                )

            imported_after = args.provider_imported_before + count
            if imported_after > provider_total:
                fail("Provider-odds cursor exceeds the current source table row count.")
            if count == 0 and imported_after < provider_total:
                fail("Provider-odds keyset returned no rows before reaching the source total.")
            status = "complete" if imported_after >= provider_total else "in_progress"

            manifest["tables"]["provider_odds"] = count
            manifest["rows_written_to_sql"] = count
            manifest["provider_odds_last_id"] = last_id or args.provider_after_id or None
            manifest["provider_rows_before"] = args.provider_imported_before
            manifest["provider_rows_after"] = imported_after
            manifest["provider_source_total"] = provider_total
            manifest["provider_status"] = status
            manifest["verify_expected"] = {
                "app_users": 1,
                "provider_odds": imported_after,
            }
            write_import_state(
                args.out_dir / "provider_odds_state.sql",
                "provider_odds",
                last_id or args.provider_after_id or None,
                imported_after,
                provider_total,
                status,
            )
            print(f"Exported provider_odds: {count} rows; progress {imported_after}/{provider_total}")

    expected = manifest["verify_expected"]
    verification_sql = " UNION ALL\n".join(
        "SELECT "
        + sql_literal(table)
        + " AS table_name, COUNT(*) AS actual, "
        + str(int(count))
        + " AS expected FROM "
        + quote_ident(table)
        for table, count in expected.items()
    ) + ";\n"
    (args.out_dir / "verify.sql").write_text(
        "-- Source-to-destination count checks generated by the read-only export.\n"
        + verification_sql,
        encoding="utf-8",
    )
    (args.out_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, default=str),
        encoding="utf-8",
    )
    print("Export complete. Source transaction was read-only; no Supabase data was changed.")
    print(json.dumps(manifest, indent=2, default=str))


if __name__ == "__main__":
    main()
