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


def main() -> None:
    # Preserve PostgreSQL array / JSONB fields used by project_work_log.
    changed_files = ["src/lib/db.ts", "docs/D1_BACKEND_RESCUE_CHECKPOINT_2026-12-16.md"]
    test_results = {"vitest": "pass", "deployment": {"status": "success", "attempts": 2}}
    assert json.loads(exporter.sql_literal(changed_files)) == changed_files
    assert json.loads(exporter.sql_literal(test_results)) == test_results

    core_tables = dict(exporter.CORE_TABLES)
    assert core_tables["project_work_log"] == (
        "id", "task_key", "task_title", "status", "summary", "changed_files",
        "commit_sha", "deployment_ref", "test_results", "blocker", "created_at",
    )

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

        print(
            "PASS: project work-log arrays/JSONB preserved; 610 rows exported in 3 small files; all INSERTs under 92 KB; "
            "SQLite replay and idempotent retry preserved exactly 610 rows; "
            "oversized row rejected."
        )


if __name__ == "__main__":
    main()
