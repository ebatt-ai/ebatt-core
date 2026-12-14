-- Migration 0138: first-party counting foundation (EBATT-1000 Sprint 1, SA_7A).
-- Additive only: five new STRICT tables, seven indexes and one seeded switch row.
-- No DROP, no ALTER, no table rebuild, no backfill. Counting ships dark (value '0');
-- the owner flips it after SA_9 is live (OD-64).
-- The only CHECK is the numeric view_hour range; channel/device vocabularies live in
-- src/lib/analytics/channel.ts (the 0081 house rule: no vocabulary CHECKs).
-- analytics_events, analytics_crawler_hits and analytics_web_vitals write no row here;
-- they are created for the programme's later use (SA_7B).
-- migrations/ is a frozen path: the deploy gate parks for the owner, who takes a D1
-- Time Travel bookmark before approving. Rollback is Time Travel.

CREATE TABLE IF NOT EXISTS analytics_page_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host TEXT NOT NULL,
  page_path TEXT NOT NULL,
  channel TEXT NOT NULL,
  source TEXT,
  country_code TEXT,
  city TEXT,
  device_type TEXT,
  view_day TEXT NOT NULL,
  view_hour INTEGER NOT NULL CHECK (view_hour BETWEEN 0 AND 23),
  visitor_hash TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  occurred_at INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_analytics_page_views_host_occurred
  ON analytics_page_views(host, occurred_at);
CREATE INDEX idx_analytics_page_views_visitor_occurred
  ON analytics_page_views(visitor_hash, occurred_at);
CREATE INDEX idx_analytics_page_views_view_day
  ON analytics_page_views(view_day);

CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host TEXT NOT NULL,
  event_name TEXT NOT NULL,
  page_path TEXT NOT NULL,
  visitor_hash TEXT,
  session_hash TEXT,
  occurred_at INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_analytics_events_host_occurred
  ON analytics_events(host, occurred_at);

CREATE TABLE IF NOT EXISTS analytics_crawler_hits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host TEXT NOT NULL,
  bot TEXT NOT NULL,
  page_path TEXT NOT NULL,
  occurred_at INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_analytics_crawler_hits_host_occurred
  ON analytics_crawler_hits(host, occurred_at);
CREATE INDEX idx_analytics_crawler_hits_bot_occurred
  ON analytics_crawler_hits(bot, occurred_at);

CREATE TABLE IF NOT EXISTS analytics_web_vitals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host TEXT NOT NULL,
  page_path TEXT NOT NULL,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  rating TEXT,
  occurred_at INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_analytics_web_vitals_host_occurred
  ON analytics_web_vitals(host, occurred_at);

CREATE TABLE IF NOT EXISTS analytics_meta (
  host TEXT NOT NULL DEFAULT '',
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (host, key)
) STRICT;

INSERT INTO analytics_meta (host, key, value, updated_at)
VALUES ('', 'counting_enabled', '0', unixepoch())
ON CONFLICT(host, key) DO NOTHING;
