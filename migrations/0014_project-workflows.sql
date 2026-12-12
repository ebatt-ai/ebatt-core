-- Project workflow state tracking for AI-guided battery system design (EBATT-049 Sprint 4)
CREATE TABLE project_workflows (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_type TEXT,
  requirements_json TEXT,
  selected_battery_id TEXT,
  selected_battery_source TEXT,
  workflow_state TEXT NOT NULL DEFAULT 'requirements',
  completed_steps TEXT NOT NULL DEFAULT '[]',
  sizing_result_json TEXT,
  spatial_result_json TEXT,
  quote_request_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id)
) STRICT;

CREATE INDEX idx_project_workflows_user_id ON project_workflows(user_id);
CREATE INDEX idx_project_workflows_state ON project_workflows(workflow_state);
