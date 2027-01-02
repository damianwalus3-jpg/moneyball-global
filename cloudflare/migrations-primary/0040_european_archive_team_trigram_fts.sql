-- EUROPA-only substring index for historical club-name matching.
-- This file is intentionally applied only to the primary main database (and
-- its preview counterpart); it must not be sent to the much larger ODDS shard.
CREATE TABLE IF NOT EXISTS mb_european_archive_fts_migrations (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS mb_european_archive_fixtures_team_fts
USING fts5(
  home_team,
  away_team,
  content='mb_european_archive_fixtures',
  content_rowid='fixture_id',
  tokenize='trigram'
);

CREATE VIRTUAL TABLE IF NOT EXISTS mb_european_public_results_team_fts
USING fts5(
  home_team,
  away_team,
  content='mb_european_public_results',
  content_rowid='id',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS mb_european_archive_fixtures_team_fts_ai
AFTER INSERT ON mb_european_archive_fixtures BEGIN
  INSERT INTO mb_european_archive_fixtures_team_fts(rowid,home_team,away_team)
  VALUES(new.fixture_id,new.home_team,new.away_team);
END;

CREATE TRIGGER IF NOT EXISTS mb_european_archive_fixtures_team_fts_ad
AFTER DELETE ON mb_european_archive_fixtures BEGIN
  INSERT INTO mb_european_archive_fixtures_team_fts(
    mb_european_archive_fixtures_team_fts,rowid,home_team,away_team
  ) VALUES('delete',old.fixture_id,old.home_team,old.away_team);
END;

CREATE TRIGGER IF NOT EXISTS mb_european_archive_fixtures_team_fts_au
AFTER UPDATE OF fixture_id,home_team,away_team ON mb_european_archive_fixtures BEGIN
  INSERT INTO mb_european_archive_fixtures_team_fts(
    mb_european_archive_fixtures_team_fts,rowid,home_team,away_team
  ) VALUES('delete',old.fixture_id,old.home_team,old.away_team);
  INSERT INTO mb_european_archive_fixtures_team_fts(rowid,home_team,away_team)
  VALUES(new.fixture_id,new.home_team,new.away_team);
END;

CREATE TRIGGER IF NOT EXISTS mb_european_public_results_team_fts_ai
AFTER INSERT ON mb_european_public_results BEGIN
  INSERT INTO mb_european_public_results_team_fts(rowid,home_team,away_team)
  VALUES(new.id,new.home_team,new.away_team);
END;

CREATE TRIGGER IF NOT EXISTS mb_european_public_results_team_fts_ad
AFTER DELETE ON mb_european_public_results BEGIN
  INSERT INTO mb_european_public_results_team_fts(
    mb_european_public_results_team_fts,rowid,home_team,away_team
  ) VALUES('delete',old.id,old.home_team,old.away_team);
END;

CREATE TRIGGER IF NOT EXISTS mb_european_public_results_team_fts_au
AFTER UPDATE OF id,home_team,away_team ON mb_european_public_results BEGIN
  INSERT INTO mb_european_public_results_team_fts(
    mb_european_public_results_team_fts,rowid,home_team,away_team
  ) VALUES('delete',old.id,old.home_team,old.away_team);
  INSERT INTO mb_european_public_results_team_fts(rowid,home_team,away_team)
  VALUES(new.id,new.home_team,new.away_team);
END;

-- Build each external-content index once, recording progress separately.
-- If the second rebuild is interrupted, the first is not repeated on retry.
INSERT INTO mb_european_archive_fixtures_team_fts(mb_european_archive_fixtures_team_fts)
SELECT 'rebuild'
WHERE NOT EXISTS (
  SELECT 1 FROM mb_european_archive_fts_migrations
  WHERE name='0040_european_archive_fixtures_team_trigram_fts'
);

INSERT INTO mb_european_archive_fts_migrations(name,applied_at)
SELECT '0040_european_archive_fixtures_team_trigram_fts',CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM mb_european_archive_fts_migrations
  WHERE name='0040_european_archive_fixtures_team_trigram_fts'
);

INSERT INTO mb_european_public_results_team_fts(mb_european_public_results_team_fts)
SELECT 'rebuild'
WHERE NOT EXISTS (
  SELECT 1 FROM mb_european_archive_fts_migrations
  WHERE name='0040_european_public_results_team_trigram_fts'
);

INSERT INTO mb_european_archive_fts_migrations(name,applied_at)
SELECT '0040_european_public_results_team_trigram_fts',CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM mb_european_archive_fts_migrations
  WHERE name='0040_european_public_results_team_trigram_fts'
);
