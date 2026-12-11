-- Rename the site's own event/contact tables to the names the platform's
-- re-check reads (shipsite_events, shipsite_contact_messages), keeping rows.
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  payload TEXT NOT NULL,
  email TEXT,
  message TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO shipsite_contact_messages (id, path, payload, email, message, user_agent, created_at)
  SELECT 'msg_legacy_' || id, '/contact/', json_object('email', email, 'message', message),
         email, message, user_agent, created_at
  FROM contact_messages;

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  probe INTEGER NOT NULL DEFAULT 0,
  props TEXT,
  path TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO shipsite_events (id, name, probe, props, path, created_at)
  SELECT 'evt_legacy_' || id, name, probe, props, NULL, created_at
  FROM site_events;

CREATE INDEX IF NOT EXISTS idx_shipsite_events_name_time ON shipsite_events (name, probe, created_at);

DROP TABLE IF EXISTS site_events;
DROP TABLE IF EXISTS contact_messages;
