#!/usr/bin/env python3
"""Read the D1 import cursor and gate provider-odds continuation on core import."""
from __future__ import annotations

import json
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: read_d1_import_state.py wrangler-output.json GITHUB_OUTPUT")

    raw = Path(sys.argv[1]).read_text(encoding="utf-8").strip()
    start, end = raw.find("["), raw.rfind("]")
    if start < 0 or end < start:
        raise SystemExit("D1 returned no JSON result array for import-state lookup.")

    payload = json.loads(raw[start : end + 1])
    rows = []
    for item in payload:
        if isinstance(item, dict):
            rows.extend(item.get("results") or [])

    states = {str(row["dataset"]): row for row in rows if isinstance(row, dict) and row.get("dataset")}
    core = states.get("core")
    if not core or str(core.get("status")) != "complete":
        raise SystemExit("Core dataset is not marked complete. Import and verify core records first.")

    provider = states.get("provider_odds")
    last_id = "" if not provider or provider.get("last_id") is None else str(provider["last_id"])
    imported_rows = 0 if not provider else int(provider.get("imported_rows") or 0)
    expected_rows = 0 if not provider else int(provider.get("expected_rows") or 0)
    status = "pending" if not provider else str(provider.get("status") or "pending")
    skip = "true" if status == "complete" else "false"

    with Path(sys.argv[2]).open("a", encoding="utf-8") as output:
        output.write(f"last_id={last_id}\n")
        output.write(f"imported_rows={imported_rows}\n")
        output.write(f"skip={skip}\n")
    print(f"Core import: complete; provider odds already imported: {imported_rows} rows; status: {status}.")


if __name__ == "__main__":
    main()
