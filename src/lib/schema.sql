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

ALTER TABLE guests ADD COLUMN IF NOT EXISTS bounced boolean NOT NULL DEFAULT false;

-- One row per email, saved before it is sent. dedupe is the unique key (run, guest, type), or the file for a file-error email.
CREATE TABLE IF NOT EXISTS outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint REFERENCES runs (id) ON DELETE CASCADE,
  file_row int NOT NULL DEFAULT 0,
  kind text NOT NULL,
  dedupe text NOT NULL UNIQUE,
  to_address text NOT NULL,
  subject text,
  body text,
  message_id text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'recorded', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  problem text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS outbox_by_run ON outbox (run_id, status);

CREATE INDEX IF NOT EXISTS outbox_by_sent ON outbox (sent_at) WHERE status = 'sent';

-- Incoming mail. Mail that is not about an event keeps its ID only, so it is not read twice.
CREATE TABLE IF NOT EXISTS messages (
  message_id text PRIMARY KEY,
  run_id bigint REFERENCES runs (id) ON DELETE CASCADE,
  file_row int,
  kind text NOT NULL CHECK (kind IN ('reply', 'auto', 'bounce', 'notice', 'unmatched')),
  from_address text,
  subject text,
  body text,
  note text,
  received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_by_run ON messages (run_id);

CREATE TABLE IF NOT EXISTS locks (
  name text PRIMARY KEY,
  held_until timestamptz NOT NULL
);

ALTER TABLE guests ADD COLUMN IF NOT EXISTS extra_confirmed int NOT NULL DEFAULT 0;

ALTER TABLE guests ADD COLUMN IF NOT EXISTS extra_unconfirmed boolean NOT NULL DEFAULT false;

ALTER TABLE guests ADD COLUMN IF NOT EXISTS large_pending int;

ALTER TABLE guests ADD COLUMN IF NOT EXISTS dietary jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE guests ADD COLUMN IF NOT EXISTS first_yes_at timestamptz;

ALTER TABLE guests ADD COLUMN IF NOT EXISTS host_note text;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS added_by_host boolean NOT NULL DEFAULT false;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS ai jsonb;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_at timestamptz;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS outcome text;

ALTER TABLE runs ADD COLUMN IF NOT EXISTS report text;

ALTER TABLE runs ADD COLUMN IF NOT EXISTS incomplete boolean NOT NULL DEFAULT false;

ALTER TABLE runs ADD COLUMN IF NOT EXISTS closed_at timestamptz;

ALTER TABLE guests ADD COLUMN IF NOT EXISTS result text;

ALTER TABLE guests ADD COLUMN IF NOT EXISTS seats int;
