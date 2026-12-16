#!/usr/bin/env python3
"""Regression tests for flat and nested Wrangler D1 verification JSON."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_d1_import import extract_actual_counts, parse_json_document, verify_counts


def main() -> None:
    expected = {"app_users": 1, "matches": 5, "moneyball_tracker_source_audit": 0}
    manifest = {"verify_expected": expected}

    # Flat D1 result envelope.
    flat = [
        {
            "results": [
                {"table_name": "app_users", "actual": 1, "expected": 1},
                {"table_name": "matches", "actual": 5, "expected": 5},
                {"table_name": "moneyball_tracker_source_audit", "actual": 0, "expected": 0},
            ],
            "success": True,
        }
    ]
    assert extract_actual_counts(flat) == expected
    verify_counts(manifest, flat)

    # Wrangler's multi-statement --file response may nest each D1Result in an
    # outer results array. This was the production shape missed by the old
    # one-level parser.
    nested = [
        {
            "results": [
                {
                    "results": [
                        {"table_name": "app_users", "actual": 1, "expected": 1}
                    ],
                    "success": True,
                    "meta": {"served_by_region": "WEUR"},
                },
                {
                    "results": [
                        {"table_name": "matches", "actual": 5, "expected": 5}
                    ],
                    "success": True,
                    "meta": {"served_by_region": "WEUR"},
                },
                {
                    "results": [
                        {
                            "table_name": "moneyball_tracker_source_audit",
                            "actual": 0,
                            "expected": 0,
                        }
                    ],
                    "success": True,
                    "meta": {"served_by_region": "WEUR"},
                },
            ],
            "success": True,
        }
    ]
    assert extract_actual_counts(nested) == expected
    verify_counts(manifest, nested)

    # Production verification now returns one wide row: one scalar subquery
    # per table, with aliases ending in __count. It is intentionally not a
    # UNION ALL query and includes the zero-row source table.
    wide = [
        {
            "results": [
                {
                    "app_users__count": 1,
                    "matches__count": 5,
                    "moneyball_tracker_source_audit__count": 0,
                }
            ],
            "success": True,
        }
    ]
    assert extract_actual_counts(wide) == expected
    verify_counts(manifest, wide)

    # Also tolerate standard Wrangler text around a valid JSON payload.
    raw = "Wrangler diagnostic prefix\\n" + json.dumps(nested) + "\\nend"
    parsed = parse_json_document(raw)
    assert extract_actual_counts(parsed) == expected

    # Missing count rows must fail loudly rather than reporting 'got None' for
    # every table and obscuring the response-shape problem.
    try:
        verify_counts(manifest, [{"results": []}])
    except ValueError as exc:
        assert "did not contain count rows" in str(exc)
    else:
        raise AssertionError("Missing destination count rows were not rejected")

    # Conflicting duplicate table results are also a hard error.
    conflicting = [
        {"table_name": "matches", "actual": 5},
        {"table_name": "matches", "actual": 4},
    ]
    try:
        extract_actual_counts(conflicting)
    except ValueError as exc:
        assert "conflicting row counts" in str(exc)
    else:
        raise AssertionError("Conflicting table counts were not rejected")

    print(
        "PASS: flat and nested Wrangler D1 envelopes parsed; zero-row tables "
        "preserved; prefixed JSON handled; missing and conflicting counts rejected."
    )


if __name__ == "__main__":
    main()
