-- Site events (the conversion funnel's own steps: page_view, task_start,
-- task_complete, export, paywall_shown, cta_click) and the real weekly
-- results count the pricing page shows beside the offer.
CREATE TABLE IF NOT EXISTS site_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  probe      INTEGER NOT NULL DEFAULT 0, -- 1 = an automated browser's event, not a visitor's
  props      TEXT,                     -- the attempt id on task_* events, for the weekly results count
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_events_name_time ON site_events (name, probe, created_at);
