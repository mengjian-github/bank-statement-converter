-- Bank Statement Converter: usage counters, orders (packs and subscriptions),
-- sign-in sessions and the contact form's messages.
CREATE TABLE IF NOT EXISTS usage_rows (
  scope_id TEXT NOT NULL,
  period   TEXT NOT NULL, -- 'YYYY-MM-DD' for the free daily cap, 'YYYY-MM' for a subscription month, 'pack:<order id>' for a pack
  pages    INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope_id, period)
);

CREATE TABLE IF NOT EXISTS orders (
  id           TEXT PRIMARY KEY,   -- our own id (or the Stripe checkout session id)
  scope_id     TEXT NOT NULL,
  email        TEXT,
  tier         TEXT NOT NULL,      -- pack150 | plus | plus-annual | studio | studio-annual
  kind         TEXT NOT NULL,      -- pack | subscription
  amount_usd   REAL NOT NULL,
  provider     TEXT NOT NULL DEFAULT 'stripe',
  provider_ref TEXT,
  status       TEXT NOT NULL DEFAULT 'active', -- active | expired | refunded | canceled
  period_start TEXT,
  period_end   TEXT,               -- pack expiry (12 months) or the paid-through date
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_scope ON orders (scope_id, status, period_end);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  scope_id   TEXT NOT NULL,
  email      TEXT NOT NULL,
  provider   TEXT NOT NULL DEFAULT 'google',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL,
  message    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT
);
