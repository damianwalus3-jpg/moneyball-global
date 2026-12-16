#!/usr/bin/env python3
"""Fail a D1 import stage if SQLite reports any foreign-key violations."""
from __future__ import annotations

import json
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: check_d1_foreign_keys.py wrangler-foreign-key-check.json")

    raw = Path(sys.argv[1]).read_text(encoding="utf-8").strip()
    start, end = raw.find("["), raw.rfind("]")
    if start < 0 or end < start:
        raise SystemExit("D1 foreign_key_check did not return a JSON result array.")

    payload = json.loads(raw[start : end + 1])
    violations = []
    for item in payload:
        if isinstance(item, dict):
            violations.extend(item.get("results") or [])

    if violations:
        print("D1 foreign-key violations found:", file=sys.stderr)
        for violation in violations[:20]:
            print(json.dumps(violation, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)

    print("PASS: PRAGMA foreign_key_check returned zero violations.")


if __name__ == "__main__":
    main()
