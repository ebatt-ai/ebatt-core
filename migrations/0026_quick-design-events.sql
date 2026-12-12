-- 0026_quick-design-events.sql
-- EBATT-109 Sprint 5 Phase 2: Quick Design analytics event tracking

CREATE TABLE IF NOT EXISTS quick_design_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('step_enter', 'step_complete', 'flow_complete', 'flow_abandon', 'lead_capture_open', 'lead_capture_submit')),
  step INTEGER,
  application_id TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_qde_session ON quick_design_events(session_id);
CREATE INDEX IF NOT EXISTS idx_qde_type ON quick_design_events(event_type);
CREATE INDEX IF NOT EXISTS idx_qde_created ON quick_design_events(created_at);
