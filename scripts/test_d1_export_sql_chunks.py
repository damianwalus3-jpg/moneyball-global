#!/usr/bin/env python3
"""Offline regression tests for bounded, idempotent D1 SQL export parts."""
from __future__ import annotations

import importlib
import json
import sqlite3
import sys
import tempfile
import types
from pathlib import Path

# The tested writer does not need a live PostgreSQL driver. Stub its import so
# the SQL exporter can be tested in a clean Python runner without credentials.
psycopg_module = types.ModuleType("psycopg")
psycopg_rows_module = types.ModuleType("psycopg.rows")
psycopg_rows_module.dict_row = object()
sys.modules.setdefault("psycopg", psycopg_module)
sys.modules.setdefault("psycopg.rows", psycopg_rows_module)
sys.path.insert(0, str(Path(__file__).resolve().parent))
exporter = importlib.import_module("export_supabase_to_d1")


def check_statement_sizes_and_execute(path: Path, connection: sqlite3.Connection) -> int:
    content = path.read_text(encoding="utf-8")
    assert "\\n" not in content, "SQL file contains literal backslash-n sequences"
    pending = ""
    count = 0

    for line in content.splitlines(keepends=True):
        if not pending and line.lstrip().startswith("--"):
            continue
        pending += line
        if sqlite3.complete_statement(pending):
            statement = pending.strip()
            if statement:
                size = len(statement.encode("utf-8"))
                assert size <= exporter.MAX_INSERT_SQL_BYTES, (
                    f"INSERT statement is {size} bytes, above "
                    f"{exporter.MAX_INSERT_SQL_BYTES}"
                )
                connection.executescript(statement)
                count += 1
            pending = ""

    assert not pending.strip(), f"Incomplete SQL at end of {path.name}"
    return count


def test_count_value_supports_psycopg_row_shapes() -> None:
    assert exporter.count_value({"count": 17}) == 17
    assert exporter.count_value((17,)) == 17


def main() -> None:
    test_count_value_supports_psycopg_row_shapes()
    # Preserve PostgreSQL array / JSONB fields used by project_work_log.
    changed_files = ["src/lib/db.ts", "docs/D1_BACKEND_RESCUE_CHECKPOINT_2026-12-16.md"]
    test_results = {"vitest": "pass", "deployment": {"status": "success", "attempts": 2}}
    core_tables = dict(exporter.CORE_TABLES)
    work_log_columns = core_tables["project_work_log"]
    assert work_log_columns == (
        "id", "task_key", "task_title", "status", "summary", "changed_files",
        "commit_sha", "deployment_ref", "test_results", "blocker", "created_at",
    )

    work_log_db = sqlite3.connect(":memory:")
    work_log_db.execute(
        "CREATE TABLE project_work_log (" +
        ", ".join(
            '"' + column + '" ' + ("INTEGER PRIMARY KEY" if column == "id" else "TEXT")
            for column in work_log_columns
        ) + ")"
    )
    work_log_row = {
        "id": 13,
        "task_key": "test-array-jsonb-preservation",
        "task_title": "Export fidelity test",
        "status": "verified",
        "summary": "Test preserves structured values.",
        "changed_files": changed_files,
        "commit_sha": "abc123",
        "deployment_ref": "worker production",
        "test_results": test_results,
        "blocker": None,
        "created_at": "2026-12-16T09:00:00+00:00",
    }
    work_log_sql = (
        "INSERT INTO project_work_log (" +
        ", ".join('"' + column + '"' for column in work_log_columns) +
        ") VALUES (" +
        ", ".join(exporter.sql_literal(work_log_row[column]) for column in work_log_columns) +
        ")"
    )
    work_log_db.execute(work_log_sql)
    stored = work_log_db.execute(
        "SELECT changed_files, test_results FROM project_work_log WHERE id = 13"
    ).fetchone()
    assert json.loads(stored[0]) == changed_files
    assert json.loads(stored[1]) == test_results

    with tempfile.TemporaryDirectory(prefix="moneyball-d1-sql-test-") as directory:
        root = Path(directory)
        output = root / "predictions.sql"
        rows = [
            {"id": f"prediction-{index:04d}", "note": ("match note " + str(index) + " ") * 180}
            for index in range(610)
        ]

        written = exporter.write_inserts(
            output,
            "predictions",
            ("id", "note"),
            iter(rows),
        )
        assert written == 610

        parts = sorted(root.glob("predictions.part*.sql"))
        assert len(parts) == 3, f"Expected 3 bounded files, found {len(parts)}"

        connection = sqlite3.connect(":memory:")
        connection.execute("CREATE TABLE predictions (id TEXT PRIMARY KEY, note TEXT)")

        total_statements = 0
        for part in parts:
            assert part.stat().st_size < 5_000_000, "SQL part unexpectedly exceeds 5 MB"
            total_statements += check_statement_sizes_and_execute(part, connection)

        assert total_statements > 3, "Large batches should be split into bounded INSERTs"
        actual = connection.execute("SELECT COUNT(*) FROM predictions").fetchone()[0]
        assert actual == 610, f"Expected 610 rows after replay, found {actual}"

        # INSERT OR IGNORE makes retrying every part safe and idempotent.
        for part in parts:
            check_statement_sizes_and_execute(part, connection)
        retried = connection.execute("SELECT COUNT(*) FROM predictions").fetchone()[0]
        assert retried == 610, f"Retry produced duplicate rows: {retried}"

        oversized = root / "oversized.sql"
        try:
            exporter.write_inserts(
                oversized,
                "predictions",
                ("id", "note"),
                [{"id": "too-large", "note": "x" * exporter.MAX_INSERT_SQL_BYTES}],
            )
        except SystemExit as exc:
            assert exc.code == 2
        else:
            raise AssertionError("Oversized row was not rejected before D1 import")

        # The workflow's D1 Write preflight creates and drops a throwaway
        # table through the same remote --file import route, leaving no object.
        probe_db = sqlite3.connect(":memory:")
        probe_sql = (
            'CREATE TABLE IF NOT EXISTS "__moneyball_d1_write_permission_probe" '
            '(probe_id INTEGER PRIMARY KEY);\n'
            'DROP TABLE IF EXISTS "__moneyball_d1_write_permission_probe";\n'
        )
        probe_db.executescript(probe_sql)
        leftover = probe_db.execute(
            "SELECT COUNT(*) FROM sqlite_master "
            "WHERE type = 'table' AND name = '__moneyball_d1_write_permission_probe'"
        ).fetchone()[0]
        assert leftover == 0, "D1 Write preflight must leave no persistent probe table"
        probe_db.close()

        # Destination may contain legitimate records absent from the source
        # snapshot. Verify exact source IDs and their owner instead of requiring
        # the entire target table's COUNT(*) to equal the source count.
        verify_dir = root / "verification"
        verify_dir.mkdir()
        verify_db = sqlite3.connect(":memory:")
        verify_db.execute("CREATE TABLE app_users (id TEXT PRIMARY KEY)")
        verify_db.execute("CREATE TABLE matches (id TEXT PRIMARY KEY, owner_id TEXT)")
        verify_db.execute("CREATE TABLE moneyball_tracker_source_audit (id TEXT PRIMARY KEY, owner_id TEXT)")
        verify_db.execute("INSERT INTO app_users (id) VALUES ('owner')")
        verify_db.executemany(
            "INSERT INTO matches (id, owner_id) VALUES (?, ?)",
            [("m1", "owner"), ("m2", "owner"), ("preexisting-extra", "owner"),
             ("other-owner-match", "other-owner")],
        )
        expected_counts = {
            "app_users": 1,
            "matches": 2,
            "moneyball_tracker_source_audit": 0,
        }
        verify_ids = {
            "app_users": ["owner"],
            "matches": ["m1", "m2"],
            "moneyball_tracker_source_audit": [],
        }
        expected_checks = exporter.write_verification_sql(
            verify_dir, expected_counts, verify_ids, owner_id="owner"
        )
        verify_sql = (verify_dir / "verify.sql").read_text(encoding="utf-8")
        assert verify_sql.lstrip().upper().startswith("SELECT"), (
            "Wrangler verification SQL must start with SELECT"
        )
        assert not any(line.lstrip().startswith("--") for line in verify_sql.splitlines())
        assert verify_sql.count(";") == 1
        assert "UNION" not in verify_sql.upper()
        cursor = verify_db.execute(verify_sql)
        count_row = cursor.fetchone()
        actual_counts = {
            name.removesuffix("__count"): value
            for name, value in zip((column[0] for column in cursor.description), count_row)
        }
        assert actual_counts == {"__verification_dummy": 1}, actual_counts

        actual_checks = {}
        id_files = sorted((verify_dir / "verify_ids").glob("*.sql"))
        assert len(id_files) == 3, id_files
        for sql_file in id_files:
            sql_text = sql_file.read_text(encoding="utf-8")
            assert sql_text.lstrip().upper().startswith("SELECT")
            assert sql_text.count(";") == 1
            query = verify_db.execute(sql_text)
            row = query.fetchone()
            alias = query.description[0][0].removesuffix("__count")
            actual_checks[alias] = row[0]
        assert actual_checks == expected_checks, actual_checks

        # A pre-existing record for the same owner does not create a false
        # failure, while a source ID assigned to another owner does.
        verify_db.execute(
            "UPDATE matches SET owner_id='other-owner' WHERE id='m2'"
        )
        failed = verify_db.execute(
            (verify_dir / "verify_ids" / "matches.0001.sql").read_text(encoding="utf-8")
        ).fetchone()[0]
        assert failed == 1, "Owner mismatch must be detected for source IDs"

        print(
            "PASS: project work-log arrays/JSONB preserved; 610 rows exported in 3 small files; all INSERTs under 92 KB; "
            "SQLite replay and idempotent retry preserved exactly 610 rows; "
            f"oversized row rejected; INSERT safety limit {exporter.MAX_INSERT_SQL_BYTES} bytes."
        )


if __name__ == "__main__":
    main()
