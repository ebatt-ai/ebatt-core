-- EBATT-101 Sprint 1: Hybrid simulation configs and results
-- Stores simulation metadata + summary in D1, full hourly arrays in R2

CREATE TABLE IF NOT EXISTS hybrid_simulations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_workflow_id TEXT,
  topology INTEGER NOT NULL,
  control_mode INTEGER NOT NULL DEFAULT 1,
  latitude REAL NOT NULL,
  seed INTEGER NOT NULL,
  input_json TEXT NOT NULL,
  summary_json TEXT,
  r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX idx_hybrid_simulations_user ON hybrid_simulations(user_id);
CREATE INDEX idx_hybrid_simulations_project ON hybrid_simulations(project_workflow_id);
CREATE INDEX idx_hybrid_simulations_status ON hybrid_simulations(status);
