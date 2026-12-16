#!/usr/bin/env python3
"""Read-only connectivity and source-shape check for the Supabase session pooler."""
from __future__ import annotations

import os
import sys
import psycopg
from psycopg.rows import dict_row


QUERIES = {
    "matches": "SELECT COUNT(*) AS count FROM public.matches",
    "predictions": "SELECT COUNT(*) AS count FROM public.predictions",
    "coupons": "SELECT COUNT(*) AS count FROM public.coupons",
    "coupon_legs": "SELECT COUNT(*) AS count FROM public.coupon_legs",
    "match_results": "SELECT COUNT(*) AS count FROM public.match_results",
    "bankroll_transactions": "SELECT COUNT(*) AS count FROM public.bankroll_transactions",
    "provider_odds": "SELECT COUNT(*) AS count FROM public.provider_odds",
}

OWNER_QUERY = """
SELECT COUNT(*) AS owner_count
FROM (
  SELECT DISTINCT owner_id
  FROM (
    SELECT owner_id FROM public.matches
    UNION SELECT owner_id FROM public.predictions
    UNION SELECT owner_id FROM public.coupons
    UNION SELECT owner_id FROM public.bankroll_transactions
  ) owner_ids
  WHERE owner_id IS NOT NULL
) owners
"""

def fail(message: str) -> None:
    print("ERROR: " + message, file=sys.stderr)
    raise SystemExit(2)

def main() -> None:
    url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not url:
        fail("Add SUPABASE_DB_URL to GitHub Actions repository secrets first.")
    try:
        conn = psycopg.connect(url, sslmode="require", connect_timeout=20, row_factory=dict_row)
    except Exception as exc:
        fail(f"PostgreSQL connection failed ({type(exc).__name__}). Check pooler host, port and password.")

    with conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            cur.execute("SET LOCAL statement_timeout = '60s'")
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute("SELECT current_database() AS database_name, current_setting('server_version') AS server_version")
            server = cur.fetchone()
            cur.execute(OWNER_QUERY)
            owner_count = int(cur.fetchone()["owner_count"])
            print("PostgreSQL connection: PASS")
            print("Database: " + str(server["database_name"]))
            print("Server version: " + str(server["server_version"]))
            print("Distinct business owner IDs: " + str(owner_count))
            if owner_count != 1:
                fail("Expected exactly one owner; stopped before exporting any data.")
            total = 0
            for table, query in QUERIES.items():
                cur.execute(query)
                count = int(cur.fetchone()["count"])
                total += count
                print(f"{table}: {count}")
            print(f"Read-only source sample complete: {total} rows counted.")
            print("No source records were changed or exported.")
    print("Connection diagnostic complete.")

if __name__ == "__main__":
    main()
