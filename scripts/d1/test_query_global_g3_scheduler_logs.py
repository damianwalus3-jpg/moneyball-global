"""Regression tests for the read-only G3 Worker log diagnostic."""

from __future__ import annotations

import importlib.util
import json
import os
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

MODULE_PATH = Path(__file__).with_name("query-global-g3-scheduler-logs.py")
SPEC = importlib.util.spec_from_file_location("query_global_g3_scheduler_logs", MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Unable to load G3 diagnostic module for testing.")
diagnostic = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(diagnostic)


class G3ObservabilityPermissionTests(unittest.TestCase):
    def test_http_403_writes_explicit_sanitized_unavailable_report(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            report_path = Path(directory) / "g3-report.json"
            summary_path = Path(directory) / "step-summary.md"
            environment = {
                "CLOUDFLARE_ACCOUNT_ID": "test-account",
                "CLOUDFLARE_API_TOKEN": "test-secret-must-not-be-exported",
                "G3_DIAGNOSTIC_REPORT": str(report_path),
                "GITHUB_STEP_SUMMARY": str(summary_path),
            }
            denied = urllib.error.HTTPError(
                "https://api.cloudflare.invalid/telemetry/query",
                403,
                "Forbidden",
                hdrs=None,
                fp=None,
            )
            with patch.dict(os.environ, environment, clear=False):
                with patch.object(
                    diagnostic.urllib.request,
                    "urlopen",
                    side_effect=denied,
                ):
                    with self.assertRaisesRegex(RuntimeError, "HTTP 403"):
                        diagnostic.main()

            report = json.loads(report_path.read_text(encoding="utf-8"))
            serialized = json.dumps(report)
            self.assertFalse(report["ok"])
            self.assertEqual(report["status"], "PERMISSION_DENIED")
            self.assertFalse(report["diagnostic_available"])
            self.assertFalse(report["query_executed"])
            self.assertEqual(report["http_status"], 403)
            self.assertIsNone(report["matched_scheduler_events"])
            self.assertEqual(report["events"], [])
            self.assertEqual(
                report["required_permission"],
                "Workers Observability Read",
            )
            self.assertNotIn("test-secret-must-not-be-exported", serialized)

            summary = summary_path.read_text(encoding="utf-8")
            self.assertIn("query was **not executed**", summary)
            self.assertIn("G3 scheduler health remains **unknown**", summary)
            self.assertIn("Workers Observability Read", summary)


if __name__ == "__main__":
    unittest.main()
