"""Regression tests for sanitized G4 remote D1 read diagnostics."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

MODULE = Path(__file__).with_name("run-g4-prematch-d1-read.py")
SPEC = importlib.util.spec_from_file_location("run_g4_prematch_d1_read", MODULE)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Unable to load G4 read diagnostic module.")
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class G4ReadDiagnosticTests(unittest.TestCase):
    def test_permission_failure_writes_category_without_raw_error(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            sql = root / "query.sql"
            output = root / "output.json"
            report = root / "report.json"
            sql.write_text("SELECT 1;\n", encoding="utf-8")
            secret_like_detail = "Forbidden: token=do-not-persist-this"
            with patch.object(
                module.subprocess,
                "run",
                return_value=subprocess.CompletedProcess([], 1, "", secret_like_detail),
            ):
                self.assertEqual(module.run(sql, output, report), 1)
            data = json.loads(report.read_text(encoding="utf-8"))
            self.assertEqual(data["failure_category"], "PERMISSION")
            self.assertFalse(data["raw_stderr_persisted"])
            self.assertNotIn("do-not-persist-this", report.read_text(encoding="utf-8"))
            self.assertFalse(output.exists())

    def test_unknown_failure_is_not_reported_as_pass(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            sql, output, report = root / "query.sql", root / "out.json", root / "report.json"
            sql.write_text("SELECT 1;\n", encoding="utf-8")
            with patch.object(
                module.subprocess,
                "run",
                return_value=subprocess.CompletedProcess([], 7, "", "unclassified failure"),
            ):
                self.assertEqual(module.run(sql, output, report), 7)
            data = json.loads(report.read_text(encoding="utf-8"))
            self.assertEqual(data["status"], "SOURCE_READ_FAILED")
            self.assertEqual(data["failure_category"], "UNKNOWN")
            self.assertFalse(data["ok"])

    def test_non_select_query_is_rejected_before_remote_call(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            sql, output, report = root / "query.sql", root / "out.json", root / "report.json"
            sql.write_text("DELETE FROM provider_odds;\n", encoding="utf-8")
            with patch.object(module.subprocess, "run") as remote:
                self.assertEqual(module.run(sql, output, report), 2)
                remote.assert_not_called()
            self.assertEqual(json.loads(report.read_text())["failure_category"], "READ_ONLY_GUARD")

    def test_success_writes_query_output_and_no_failure_report(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            sql, output, report = root / "query.sql", root / "out.json", root / "report.json"
            sql.write_text("-- read only\nSELECT 1;\n", encoding="utf-8")
            with patch.object(
                module.subprocess,
                "run",
                return_value=subprocess.CompletedProcess([], 0, '[{"success":true}]', ""),
            ):
                self.assertEqual(module.run(sql, output, report), 0)
            self.assertEqual(output.read_text(encoding="utf-8"), '[{"success":true}]')
            self.assertFalse(report.exists())


if __name__ == "__main__":
    unittest.main()
