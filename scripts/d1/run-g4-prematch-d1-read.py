#!/usr/bin/env python3
"""Run the read-only G4 D1 query and persist sanitized failure diagnostics."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path
from typing import Sequence


def classify_error(stderr: str) -> str:
    value = stderr.lower()
    patterns: Sequence[tuple[str, str]] = (
        ("AUTHENTICATION", r"unauthori[sz]ed|authentication|invalid api token|10000"),
        ("PERMISSION", r"forbidden|permission|not authorized|10013|10014"),
        ("RESOURCE_OR_BINDING", r"database.{0,40}not found|d1.{0,40}not found|unknown database|binding.{0,40}not found"),
        ("TRANSPORT", r"timeout|timed out|econn|network|fetch failed|socket"),
    )
    for category, pattern in patterns:
        if re.search(pattern, value):
            return category
    return "UNKNOWN"


def write_report(path: Path, category: str, exit_code: int, status: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    report = {
        "ok": False,
        "status": status,
        "diagnostic_available": True,
        "failure_category": category,
        "command": "wrangler_d1_execute_remote_read_only",
        "exit_code": exit_code,
        "raw_stderr_persisted": False,
        "note": "Raw command output is intentionally suppressed; no credential or provider payload is included.",
    }
    path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


def run(sql_path: Path, output_path: Path, report_path: Path) -> int:
    sql = sql_path.read_text(encoding="utf-8")
    first = next((line.strip() for line in sql.splitlines()
                  if line.strip() and not line.lstrip().startswith("--")), "")
    if not re.match(r"^SELECT(?:\\s|$)", first, re.IGNORECASE):
        write_report(report_path, "READ_ONLY_GUARD", 2, "QUERY_REJECTED")
        return 2

    completed = subprocess.run(
        [
            "bunx", "wrangler", "d1", "execute", "moneyball-provider-odds-db",
            "--remote", "--command=" + sql, "--json",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        write_report(report_path, classify_error(completed.stderr), completed.returncode, "SOURCE_READ_FAILED")
        return completed.returncode or 1
    if not completed.stdout.strip():
        write_report(report_path, "EMPTY_RESULT", 0, "SOURCE_READ_EMPTY")
        return 1

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(completed.stdout, encoding="utf-8")
    if report_path.exists():
        report_path.unlink()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--sql", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    return run(args.sql, args.output, args.report)


if __name__ == "__main__":
    raise SystemExit(main())
