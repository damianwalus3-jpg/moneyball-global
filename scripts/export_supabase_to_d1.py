#!/usr/bin/env python3
"""Stream a read-only Supabase PostgreSQL export into idempotent Cloudflare D1 SQL files.

The existing Supabase owner UUID and every business-record UUID are preserved.
No source records are modified. Provider odds are deliberately split into
separate 40k-row batches to respect Cloudflare D1 Free daily write limits.
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import os
import sys
from datetime import date, datetime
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

# D1 batch files are kept deliberately small. The provider_odds table is split
# into six 40,000-row slices (last slice contains the remainder).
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
    if isinstance(value, (int,)):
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
    return total


def write_batch(handle, table, col_sql, columns, rows) -> None:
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
    batch_offset: int = 0,
) -> int:
    actual = available_columns(conn, table)
    missing = [column for column in columns if column not in actual]
    if missing:
        fail(f"{table} is missing required source columns: {', '.join(missing)}")

    select_columns = ", ".join(quote_ident(column) for column in columns)
    where = ""
    params: list[Any] = []
    if "owner_id" in columns and owner_id is not None and table != "moneyball_tracker_categories":
        where = " WHERE owner_id = %s::uuid"
        params.append(owner_id)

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
        limit_sql = " LIMIT %s OFFSET %s"
        params.extend([batch_limit, batch_offset])

    query = f"SELECT {select_columns} FROM public.{quote_ident(table)}{where}{order}{limit_sql}"
    target = out_dir / f"{table}.sql"

    # Server-side cursor keeps memory bounded while the database stays read-only.
    count = 0
    with conn.cursor(name=f"d1_export_{table}", row_factory=dict_row) as cur:
        cur.itersize = 500
        cur.execute(query, params)
        def rows():
            nonlocal count
            for row in cur:
                # The source contains a single owner's data. Recreate active
                # prediction leases as idle; lease tokens are process-local.
                if table == "moneyball_prediction_scan_state":
                    row["lease_token"] = None
                    row["lease_until"] = None
                    row["status"] = "idle"
                if table == "moneyball_reschedule_sync_state":
                    row["singleton"] = 1 if row["singleton"] else 0
                count += 1
                yield row

        write_inserts(target, table, columns, rows())
    return count


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=("core", "provider_odds"), required=True)
    parser.add_argument("--provider-batch", type=int, choices=range(1, 7), default=1)
    parser.add_argument("--out-dir", type=Path, default=Path("d1-import"))
    args = parser.parse_args()

    database_url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not database_url:
        fail("SUPABASE_DB_URL GitHub Actions secret is not configured.")
    if "://" not in database_url:
        fail("SUPABASE_DB_URL does not look like a PostgreSQL connection URI.")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, Any] = {
        "phase": args.phase,
        "tables": {},
        "rows_written_to_sql": 0,
        "provider_batch": args.provider_batch if args.phase == "provider_odds" else None,
        "source_changed": False,
    }

    try:
        # Force TLS and a short connection timeout; never print connection data.
        conn = psycopg.connect(
            database_url,
            sslmode="require",
            connect_timeout=20,
            row_factory=dict_row,
        )
    except Exception as exc:
        fail(f"Could not connect to the source PostgreSQL database ({type(exc).__name__}).")

    with conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            cur.execute("SET LOCAL statement_timeout = '10min'")
        owner_id, user = source_owner_and_user(conn)

        if args.phase == "core":
            # Preserve the only existing owner ID and e-mail but do not import
            # any Supabase password hash, refresh token or access token.
            user_created = user["created_at"]
            user_row = {
                "id": owner_id,
                "email": user["email"],
                "password_hash": "",
                "password_salt": "",
                "created_at": user_created,
                "updated_at": user_created,
                "disabled": 0,
            }
            user_file = args.out_dir / "000_app_users.sql"
            write_inserts(
                user_file,
                "app_users",
                ("id","email","password_hash","password_salt","created_at","updated_at","disabled"),
                [user_row],
            )
            manifest["tables"]["app_users"] = 1
            manifest["rows_written_to_sql"] += 1

            for index, (table, columns) in enumerate(CORE_TABLES, start=1):
                count = export_table(
                    conn, args.out_dir, table, columns,
                    owner_id=owner_id,
                )
                manifest["tables"][table] = count
                manifest["rows_written_to_sql"] += count
                print(f"Exported {table}: {count} rows")

            if manifest["rows_written_to_sql"] > 90_000:
                fail(
                    "Core import would exceed the 90,000-row safety ceiling for a "
                    "100,000-rows/day D1 Free limit. Split the core import before writing to D1."
                )
        else:
            batch_size = PROVIDER_ROWS_PER_BATCH
            offset = (args.provider_batch - 1) * batch_size
            count = export_table(
                conn, args.out_dir, "provider_odds", PROVIDER_ODDS_COLUMNS,
                owner_id=owner_id,
                batch_limit=batch_size,
                batch_offset=offset,
            )
            manifest["tables"]["provider_odds"] = count
            manifest["rows_written_to_sql"] = count
            manifest["provider_batch_offset"] = offset
            print(f"Exported provider_odds batch {args.provider_batch}: {count} rows")

    if args.phase == "core":
        manifest["verify_expected"] = dict(manifest["tables"])
    else:
        manifest["verify_expected"] = {
            "app_users": 1,
            "provider_odds": (args.provider_batch - 1) * PROVIDER_ROWS_PER_BATCH
            + manifest["tables"]["provider_odds"],
        }

    expected = manifest["verify_expected"]
    verification_sql = " UNION ALL\\n".join(
        "SELECT "
        + sql_literal(table)
        + " AS table_name, COUNT(*) AS actual, "
        + str(int(count))
        + " AS expected FROM "
        + quote_ident(table)
        for table, count in expected.items()
    ) + ";\\n"
    (args.out_dir / "verify.sql").write_text(
        "-- Destination count checks generated from the read-only export manifest.\\n"
        + verification_sql,
        encoding="utf-8",
    )

    manifest_path = args.out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, default=str), encoding="utf-8")
    print("Export complete. Source transaction was read-only; no Supabase data was changed.")
    print(json.dumps(manifest, indent=2, default=str))


if __name__ == "__main__":
    main()
