-- Re-read the existing API-Football season catalog now that the importer
-- supports the reviewed GLOBAL top-tier leagues and major domestic cups.
-- This is intentionally a one-time catalogue refresh: it does not delete
-- fixtures, verified results, odds or xG rows and leaves all import cursors
-- under the existing one-request-per-cron-run quota.
UPDATE mb_european_archive_catalog
SET status = 'queued',
    next_page = 1,
    next_attempt_at = NULL,
    last_error_code = NULL,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE season >= 2024
  AND status IN ('complete', 'running');
