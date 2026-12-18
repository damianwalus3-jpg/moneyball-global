-- Store redacted provider diagnostics so archive failures can be fixed from the app.
ALTER TABLE mb_european_archive_catalog ADD COLUMN last_error_detail TEXT;
ALTER TABLE mb_european_archive_seasons ADD COLUMN last_error_detail TEXT;
ALTER TABLE mb_european_archive_seasons ADD COLUMN standings_last_error_detail TEXT;
