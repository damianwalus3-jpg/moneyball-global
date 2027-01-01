#!/usr/bin/env python3
"""Read-only sanitized G3 scheduled-import Worker log summaries via Cloudflare Observability."""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

MARKER = "[moneyball-global-g3-oddspapi-scheduled]"
API_BASE = "https://api.cloudflare.com/client/v4"
REQUIRED_READ_PERMISSION = "Workers Observability Read"


def sanitize_reason(value: object) -> str:
    text = str(value or "")[:160]
    text = re.sub(r"(?i)(apiKey=)[^&\s]+", r"\1[REDACTED]", text)
    text = re.sub(r"(?i)(bearer\s+)[A-Za-z0-9._~+/-]+=*", r"\1[REDACTED]", text)
    text = re.sub(r"(?i)(authorization[:=]\s*)[^,;]+", r"\1[REDACTED]", text)
    text = re.sub(r"https?://\S+", "[URL]", text)
    return text


def diagnostic_report_path() -> Path:
    return Path(os.environ.get(
        "G3_DIAGNOSTIC_REPORT",
        "artifacts/global-g3-scheduler-diagnostic.json",
    ))


def write_report(output: dict[str, object]) -> Path:
    path = diagnostic_report_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(output, indent=2), encoding="utf-8")
    return path


def append_step_summary(message: str) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    if not summary_path:
        return
    with Path(summary_path).open("a", encoding="utf-8") as summary:
        summary.write(message.rstrip() + "\n")


def safe_progress(message: object) -> dict[str, object] | None:
    raw = str(message or "")
    index = raw.find(MARKER)
    if index < 0:
        return None
    payload = raw[index + len(MARKER):].strip()
    if not payload:
        return {"parse": "empty"}
    try:
        value = json.loads(payload)
    except Exception:
        return {"parse": "non_json", "message": sanitize_reason(payload)}
    if not isinstance(value, dict):
        return {"parse": "unexpected_shape"}
    allowed = (
        "status", "action", "phase", "reason", "targets", "tournaments_queried",
        "tournaments_total", "historical_fixtures_queried",
        "historical_fixtures_total", "quotes_saved", "provider_errors",
    )
    result: dict[str, object] = {}
    for key in allowed:
        if key not in value:
            continue
        item = value[key]
        result[key] = sanitize_reason(item) if key in ("status", "action", "phase", "reason") else item
    return result


def write_permission_denied_report() -> Path:
    output: dict[str, object] = {
        "ok": False,
        "status": "PERMISSION_DENIED",
        "diagnostic_available": False,
        "query_executed": False,
        "http_status": 403,
        "window": "last_7_days",
        "matched_scheduler_events": None,
        "events": [],
        "required_permission": REQUIRED_READ_PERMISSION,
        "note": (
            "Cloudflare denied the telemetry query. No scheduler events were read; "
            "G3 scheduler health is unknown and must not be inferred from this report."
        ),
    }
    path = write_report(output)
    append_step_summary(
        "### ⚠️ G3 Worker log diagnostic: Cloudflare permission denied\n\n"
        "The telemetry query was **not executed** (HTTP 403). This report contains no "
        "scheduler events, so G3 scheduler health remains **unknown**. Grant the existing "
        f"Cloudflare Actions token the read-only permission **{REQUIRED_READ_PERMISSION}** "
        "for this account, then rerun the diagnostic. Do not grant write access or put a "
        "token value in chat or source control. The diagnostic remains failed until access "
        "is corrected."
    )
    print(
        "G3_SCHEDULER_DIAGNOSTIC_UNAVAILABLE "
        + json.dumps({
            "status": "PERMISSION_DENIED",
            "http_status": 403,
            "query_executed": False,
            "report": str(path),
        }),
        file=sys.stderr,
    )
    return path


def main() -> int:
    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    if not account_id or not token:
        raise RuntimeError("Cloudflare Observability credentials are not configured in Actions.")

    now_ms = int(time.time() * 1000)
    from_ms = now_ms - 7 * 24 * 60 * 60 * 1000
    body = {
        "queryId": "moneyball-global-g3-scheduled-cron-diagnostic",
        "timeframe": {"from": from_ms, "to": now_ms},
        "view": "events",
        "limit": 2000,
        "dry": True,
        "ignoreSeries": True,
        "parameters": {
            "datasets": [],
            "filterCombination": "and",
            "filters": [
                {
                    "kind": "filter",
                    "key": "$metadata.message",
                    "operation": "includes",
                    "type": "string",
                    "value": MARKER,
                }
            ],
        },
    }
    request = urllib.request.Request(
        f"{API_BASE}/accounts/{account_id}/workers/observability/telemetry/query",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        if error.code == 403:
            write_permission_denied_report()
            raise RuntimeError(
                "Cloudflare Observability HTTP 403; grant the existing Actions token "
                f"the {REQUIRED_READ_PERMISSION} read-only permission."
            ) from None
        raise RuntimeError(f"Cloudflare Observability HTTP {error.code}") from None

    if payload.get("success") is not True:
        errors = payload.get("errors") or []
        summary = "; ".join(
            sanitize_reason(item.get("message", "query failed"))
            for item in errors[:3] if isinstance(item, dict)
        )
        raise RuntimeError("Cloudflare Observability query failed: " + (summary or "unknown error"))

    result = payload.get("result") or {}
    event_block = result.get("events") or {}
    events = event_block.get("events") or []
    rows: list[dict[str, object]] = []
    for event in events:
        if not isinstance(event, dict):
            continue
        metadata = event.get("$metadata") or {}
        workers = event.get("$workers") or {}
        progress = safe_progress(metadata.get("message", ""))
        if progress is None:
            continue
        rows.append({
            "timestamp_ms": event.get("timestamp") or metadata.get("startTime"),
            "service": sanitize_reason(metadata.get("service", "")),
            "trigger": sanitize_reason(metadata.get("trigger", "")),
            "script": sanitize_reason(workers.get("scriptName", "")),
            "event_type": sanitize_reason(workers.get("eventType", "")),
            "progress": progress,
        })

    rows.sort(key=lambda item: int(item.get("timestamp_ms") or 0))
    output: dict[str, object] = {
        "ok": True,
        "status": "COMPLETE",
        "diagnostic_available": True,
        "query_executed": True,
        "window": "last_7_days",
        "query_count": event_block.get("count", len(rows)),
        "matched_scheduler_events": len(rows),
        "events": rows,
        "note": "Only sanitized scheduler progress fields are retained; credentials, owner IDs and fixture-level data are excluded.",
    }
    path = write_report(output)
    append_step_summary(
        "### G3 Worker log diagnostic: complete\n\n"
        f"Read-only telemetry query completed. Sanitized scheduler events matched: **{len(rows)}**."
    )
    print("G3_SCHEDULER_DIAGNOSTIC " + json.dumps({
        "ok": True,
        "matched_scheduler_events": len(rows),
        "latest_progress": rows[-1]["progress"] if rows else None,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print("G3_SCHEDULER_DIAGNOSTIC_FAILED " + sanitize_reason(error), file=sys.stderr)
        raise SystemExit(1)
