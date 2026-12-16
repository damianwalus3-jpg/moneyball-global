#!/usr/bin/env python3
"""Read durable D1 import markers and write safe workflow outputs."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any


def read_rows(path: str) -> list[dict[str, Any]]:
    raw = Path(path).read_text(encoding="utf-8").strip()
    start, end = raw.find("["), raw.rfind("]")
    if start < 0 or end < start:
        raise SystemExit("D1 returned no JSON result array for import-state lookup.")
    payload = json.loads(raw[start : end + 1])
    rows: list[dict[str, Any]] = []
    for item in payload:
        if isinstance(item, dict):
            rows.extend(row for row in (item.get("results") or []) if isinstance(row, dict))
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("input_json")
    parser.add_argument("github_output")
    parser.add_argument("--mode", choices=("core_guard", "shard", "provider_odds"), required=True)
    parser.add_argument("--dataset", choices=("predictions_a", "predictions_b"))
    args = parser.parse_args()

    rows = read_rows(args.input_json)
    states = {
        str(row["dataset"]): row
        for row in rows
        if row.get("dataset") is not None
    }

    output_values: dict[str, str] = {}

    if args.mode == "core_guard":
        core = states.get("core")
        if not core or str(core.get("status")) != "complete":
            raise SystemExit("The main/core D1 import is not complete and verified.")
        output_values["ready"] = "true"
        print("PASS: core D1 data import is marked complete.")

    elif args.mode == "shard":
        if not args.dataset:
            raise SystemExit("--dataset is required for shard mode.")
        state = states.get(args.dataset)
        complete = bool(state) and str(state.get("status")) == "complete"
        output_values["skip"] = "true" if complete else "false"
        print(f"{args.dataset}: {'already imported' if complete else 'pending import'}.")

    else:
        dependencies = states.get("odds_dependencies")
        provider = states.get("provider_odds")
        dependencies_done = bool(dependencies) and str(dependencies.get("status")) == "complete"
        provider_done = bool(provider) and str(provider.get("status")) == "complete"

        output_values["include_dependencies"] = "false" if dependencies_done else "true"
        output_values["skip"] = "true" if provider_done else "false"
        output_values["last_id"] = "" if not provider or provider.get("last_id") is None else str(provider["last_id"])
        output_values["imported_rows"] = "0" if not provider else str(int(provider.get("imported_rows") or 0))
        output_values["expected_rows"] = "0" if not provider else str(int(provider.get("expected_rows") or 0))
        print(
            "ODDS state: dependencies="
            + ("complete" if dependencies_done else "pending")
            + ", imported="
            + output_values["imported_rows"]
            + ", status="
            + ("complete" if provider_done else "in_progress")
        )

    with Path(args.github_output).open("a", encoding="utf-8") as output:
        for key, value in output_values.items():
            output.write(f"{key}={value}\n")


if __name__ == "__main__":
    main()
