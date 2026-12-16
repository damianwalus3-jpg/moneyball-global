-- Preserve the production project work log in the D1 operational database.
-- changed_files and test_results are stored as JSON text to preserve PostgreSQL
-- arrays and JSONB values without flattening or losing field names.

CREATE TABLE IF NOT EXISTS project_work_log (
  id INTEGER PRIMARY KEY,
  task_key TEXT NOT NULL,
  task_title TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  changed_files TEXT NOT NULL,
  commit_sha TEXT,
  deployment_ref TEXT,
  test_results TEXT NOT NULL,
  blocker TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS project_work_log_created_at_idx
  ON project_work_log(created_at DESC);

CREATE INDEX IF NOT EXISTS project_work_log_task_key_idx
  ON project_work_log(task_key, created_at DESC);
