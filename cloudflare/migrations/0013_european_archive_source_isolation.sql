-- Keep independent archive providers isolated while sharing the read-only history table.
ALTER TABLE mb_european_archive_seasons
  ADD COLUMN archive_source TEXT NOT NULL DEFAULT 'API-Football'
  CHECK (archive_source IN ('API-Football', 'OpenFootball'));

CREATE INDEX IF NOT EXISTS mb_european_archive_seasons_source_queue_idx
  ON mb_european_archive_seasons(archive_source, status, next_attempt_at, last_synced_at);
