-- Durable payment event idempotence shared by the direct Stripe webhook and
-- the signed owner relay, plus the order columns they reconcile.
CREATE TABLE IF NOT EXISTS payment_events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  source TEXT,
  status TEXT NOT NULL DEFAULT 'processed', -- processed | ignored
  project_id TEXT,
  order_id TEXT,
  event_created INTEGER,
  created_at TEXT NOT NULL,
  processed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_events_order ON payment_events (order_id);

CREATE TABLE IF NOT EXISTS payment_refunds (
  refund_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  status TEXT NOT NULL DEFAULT 'pending',
  event_created INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_refunds_order ON payment_refunds (order_id, status);

ALTER TABLE orders ADD COLUMN project_id TEXT;
ALTER TABLE orders ADD COLUMN subscription_id TEXT;
ALTER TABLE orders ADD COLUMN customer_id TEXT;
ALTER TABLE orders ADD COLUMN payment_intent_id TEXT;
ALTER TABLE orders ADD COLUMN invoice_id TEXT;
ALTER TABLE orders ADD COLUMN charge_id TEXT;
ALTER TABLE orders ADD COLUMN price_id TEXT;
ALTER TABLE orders ADD COLUMN currency TEXT;
ALTER TABLE orders ADD COLUMN amount_paid_cents INTEGER;
ALTER TABLE orders ADD COLUMN refunded_usd REAL DEFAULT 0;
ALTER TABLE orders ADD COLUMN last_event_created INTEGER;
ALTER TABLE orders ADD COLUMN updated_at TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_subscription ON orders (subscription_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders (customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_payment_intent ON orders (payment_intent_id);
CREATE INDEX IF NOT EXISTS idx_orders_charge ON orders (charge_id);
