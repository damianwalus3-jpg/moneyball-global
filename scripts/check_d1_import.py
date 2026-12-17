#!/usr/bin/env python3
"""Compare exported source row-count expectations with Cloudflare D1 verification output.

Wrangler can return one D1Result per SQL statement, wrapped inside one or more
outer JSON envelopes when --file contains multiple SELECT statements. Walk the
full response tree instead of assuming a single fixed envelope depth.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Iterator


TABLE_KEYS = ("table_name", "tablename", "table")
COUNT_KEYS = ("actual", "actual_count", "row_count", "count")


def parse_json_document(raw: str) -> Any:
    """Parse Wrangler JSON even when harmless text appears before/after it."""
    text = raw.strip()
    if not text:
        raise ValueError("D1 verification output is empty.")

    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    decoder = json.JSONDecoder()
    candidates: list[tuple[int, Any]] = []
    for index, character in enumerate(text):
        if character not in "[{":
            continue
        try:
            payload, end = decoder.raw_decode(text, index)
        except json.JSONDecodeError:
            continue
        if isinstance(payload, (dict, list)):
            candidates.append((end - index, payload))

    if not candidates:
        raise ValueError("D1 verification output does not contain a valid JSON object or array.")

    # The outer Wrangler envelope is the largest valid JSON document. Choosing
    # it preserves every nested result rather than an inner partial fragment.
    return max(candidates, key=lambda candidate: candidate[0])[1]


def walk_dicts(value: Any) -> Iterator[dict[str, Any]]:
    """Yield every dictionary nested in Wrangler's D1Result response shape."""
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from walk_dicts(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk_dicts(child)


def extract_actual_counts(payload: Any) -> dict[str, int]:
    """Extract row counts from tall or wide Wrangler SELECT result envelopes."""
    actual: dict[str, int] = {}
    for row in walk_dicts(payload):
        normalized = {str(key).strip().lower(): value for key, value in row.items()}

        # Tall result shape: table_name + actual.
        table = next((normalized[key] for key in TABLE_KEYS if key in normalized), None)
        count = next((normalized[key] for key in COUNT_KEYS if key in normalized), None)
        if table is not None and count is not None:
            table_name = str(table)
            try:
                row_count = int(count)
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    f"D1 returned a non-integer row count for {table_name!r}."
                ) from exc
            previous = actual.get(table_name)
            if previous is not None and previous != row_count:
                raise ValueError(
                    f"D1 returned conflicting row counts for {table_name!r}: "
                    f"{previous} and {row_count}."
                )
            actual[table_name] = row_count

        # Wide result shape: one SELECT row with aliases such as
        # app_users__count and matches__count.
        for key, value in normalized.items():
            if not key.endswith("__count"):
                continue
            table_name = key[:-7]
            try:
                row_count = int(value)
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    f"D1 returned a non-integer row count for {table_name!r}."
                ) from exc
            previous = actual.get(table_name)
            if previous is not None and previous != row_count:
                raise ValueError(
                    f"D1 returned conflicting row counts for {table_name!r}: "
                    f"{previous} and {row_count}."
                )
            actual[table_name] = row_count

    return actual


def verify_counts(manifest: dict[str, Any], payload: Any) -> None:
    expected = manifest.get("verify_expected", {})
    if not isinstance(expected, dict) or not expected:
        raise ValueError("Export manifest has no verify_expected table counts.")

    actual = extract_actual_counts(payload)
    missing = sorted(set(expected) - set(actual))
    if missing:
        found = ", ".join(sorted(actual)) or "(none)"
        raise ValueError(
            "D1 verification response did not contain count rows for: "
            + ", ".join(missing)
            + ". Parsed tables: "
            + found
        )

    failures = []
    for table, count in expected.items():
        seen = actual[table]
        if seen != int(count):
            failures.append(f"{table}: expected {count}, got {seen}")
        else:
            print(f"PASS {table}: {seen} rows")

    if failures:
        for failure in failures:
            print("FAIL " + failure, file=sys.stderr)
        raise SystemExit(1)

    print(
        f"D1 import verification passed. "
        f"All {len(expected)} source table counts match the destination."
    )


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: check_d1_import.py manifest.json wrangler-verification.json")

    manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    verification_path = Path(sys.argv[2])
    try:
        if verification_path.is_dir():
            payloads = [
                parse_json_document(path.read_text(encoding="utf-8"))
                for path in sorted(verification_path.glob("*.json"))
            ]
            if not payloads:
                raise ValueError("D1 verification directory contains no JSON result files.")
            verify_counts(manifest, payloads)
        else:
            payload = parse_json_document(verification_path.read_text(encoding="utf-8"))
            verify_counts(manifest, payload)
    except (ValueError, json.JSONDecodeError) as exc:
        raise SystemExit(f"D1 import verification could not parse Wrangler output: {exc}") from exc


if __name__ == "__main__":
    main()
