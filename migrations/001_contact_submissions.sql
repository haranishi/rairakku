-- Apply explicitly to a dedicated Turso database before enabling contact intake.
-- No automatic migration runs in the public request handler.
CREATE TABLE IF NOT EXISTS contact_submissions (
  id TEXT PRIMARY KEY NOT NULL,
  received_at TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json))
);
CREATE INDEX IF NOT EXISTS contact_submissions_received_at
  ON contact_submissions(received_at);
