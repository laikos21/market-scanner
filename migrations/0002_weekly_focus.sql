CREATE TABLE weekly_focus_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0,
  session_date TEXT,
  commit_token TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE weekly_focus_runs (
  id TEXT PRIMARY KEY,
  session_date TEXT NOT NULL,
  started_at TEXT NOT NULL,
  summary_json TEXT NOT NULL CHECK (json_valid(summary_json))
) STRICT;
CREATE INDEX weekly_focus_runs_started ON weekly_focus_runs(started_at DESC);
INSERT INTO weekly_focus_state (id) VALUES (1);
CREATE TABLE weekly_focus_history (
  session_date TEXT PRIMARY KEY,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE weekly_focus_outbox (
  session_date TEXT PRIMARY KEY REFERENCES weekly_focus_history(session_date),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 4096),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','delivered','failed')),
  claim_token TEXT,
  claimed_at TEXT,
  delivery_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(delivery_json))
) STRICT;
