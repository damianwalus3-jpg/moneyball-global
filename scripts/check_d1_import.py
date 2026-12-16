#!/usr/bin/env python3
"""Compare exported source row-count expectations with Cloudflare D1 verification output."""
from __future__ import annotations

import json
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: check_d1_import.py manifest.json wrangler-verification.json")

    manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    raw = Path(sys.argv[2]).read_text(encoding="utf-8").strip()
    start = raw.find("[")
    end = raw.rfind("]")
    if start < 0 or end < start:
        raise SystemExit("D1 verification response did not contain a JSON results array.")

    payload = json.loads(raw[start : end + 1])
    rows = []
    for item in payload:
        if isinstance(item, dict):
            rows.extend(item.get("results") or [])

    actual: dict[str, int] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        table = row.get("table_name")
        count = row.get("actual")
        if table is not None and count is not None:
            actual[str(table)] = int(count)

    expected = manifest.get("verify_expected", {})
    failures = []
    for table, count in expected.items():
        seen = actual.get(table)
        if seen != int(count):
            failures.append(f"{table}: expected {count}, got {seen}")
        else:
            print(f"PASS {table}: {seen} rows")

    if failures:
        for failure in failures:
            print("FAIL " + failure, file=sys.stderr)
        raise SystemExit(1)

    print("D1 import verification passed. Source data counts match the destination.")
    

if __name__ == "__main__":
    main()
