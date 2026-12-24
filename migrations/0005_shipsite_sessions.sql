-- Platform auth kit sessions (lib/shipsite-auth.mjs): one row per signed-in
-- browser session. token_hash is the SHA-256 hex of the shipsite_session
-- cookie token; expires_at is an ISO string (lexicographic compare is valid).
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT,
  user_email TEXT,
  name TEXT,
  picture TEXT,
  created_at TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_token ON shipsite_sessions (token_hash);
