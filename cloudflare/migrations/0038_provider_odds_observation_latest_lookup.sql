-- Reserved migration marker for the attempted latest-observation index.
-- The wide index was not viable on the production ODDS database (SQLITE_NOMEM).
-- Reads use the existing owner/match/time index instead; keep this no-op so
-- every database can advance through the same ordered migration history.
SELECT 1;
