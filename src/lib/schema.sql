-- Tables from build spec 6.4. Later steps add their own columns and tables.
-- Safe to run again. Statements are split on semicolons, so keep them out of comments and strings.

CREATE TABLE IF NOT EXISTS runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token text NOT NULL UNIQUE,
  event_id text NOT NULL,
  event_name text NOT NULL,
  capacity int NOT NULL,
  host_email text NOT NULL,
  reminder_gap_minutes int NOT NULL,
  window_minutes int NOT NULL,
  fingerprint text NOT NULL,
  stage text NOT NULL DEFAULT 'sending' CHECK (stage IN ('sending', 'collecting', 'closing', 'done', 'stopped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  closes_at timestamptz,
  replaced_by bigint REFERENCES runs (id)
);

CREATE UNIQUE INDEX IF NOT EXISTS one_live_run_per_file ON runs (fingerprint)
  WHERE stage IN ('sending', 'collecting', 'closing');

CREATE INDEX IF NOT EXISTS runs_by_event ON runs (lower(event_id));

CREATE TABLE IF NOT EXISTS guests (
  run_id bigint NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  file_row int NOT NULL,
  guest_id text NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  vip boolean NOT NULL,
  reply_token text NOT NULL UNIQUE,
  held_back boolean NOT NULL DEFAULT false,
  answer text CHECK (answer IN ('yes', 'no', 'unclear')),
  opted_out boolean NOT NULL DEFAULT false,
  PRIMARY KEY (run_id, file_row)
);

CREATE TABLE IF NOT EXISTS upload_log (
  visitor text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS upload_log_recent ON upload_log (visitor, at);
