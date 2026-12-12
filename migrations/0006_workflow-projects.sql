-- EBATT-023 MCP Battery System Design Workflow
-- Generated: 2026-02-24
-- Adds workflow project management tables for multi-phase battery system design

-- Projects table — top-level container for a battery system design
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  application_type TEXT,  -- substation, telecom, ups, industrial, renewable
  system_voltage INTEGER,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'active', 'completed', 'archived')),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Workflows table — one workflow per project (1:1 for now, 1:N future)
CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'created' CHECK(status IN ('created', 'active', 'paused', 'completed', 'failed')),
  current_phase TEXT NOT NULL DEFAULT 'load-profile' CHECK(current_phase IN ('load-profile', 'ieee485-calc', 'battery-select', 'spatial-layout', 'ventilation', 'documentation')),
  started_at DATETIME,
  completed_at DATETIME,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Phase history — audit trail of phase transitions
CREATE TABLE IF NOT EXISTS phase_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  phase TEXT NOT NULL CHECK(phase IN ('load-profile', 'ieee485-calc', 'battery-select', 'spatial-layout', 'ventilation', 'documentation')),
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL,  -- 'system', 'user', or user_id
  reason TEXT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Approvals — human-in-loop review records
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  phase TEXT NOT NULL CHECK(phase IN ('load-profile', 'ieee485-calc', 'battery-select', 'spatial-layout', 'ventilation', 'documentation')),
  requested_by TEXT NOT NULL,  -- user_id or 'system'
  reviewed_by TEXT,            -- user_id who approved/rejected
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'expired')),
  comments TEXT,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  expires_at DATETIME
);

-- Design results — stores output of each phase as JSON
CREATE TABLE IF NOT EXISTS design_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  phase TEXT NOT NULL CHECK(phase IN ('load-profile', 'ieee485-calc', 'battery-select', 'spatial-layout', 'ventilation', 'documentation')),
  result_json TEXT NOT NULL,   -- JSON blob of phase output
  version INTEGER NOT NULL DEFAULT 1,  -- allows re-runs of same phase
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_projects_tenant_user ON projects(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
CREATE INDEX IF NOT EXISTS idx_workflows_project ON workflows(project_id);
CREATE INDEX IF NOT EXISTS idx_workflows_tenant_user ON workflows(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_workflows_status ON workflows(status);
CREATE INDEX IF NOT EXISTS idx_phase_history_workflow ON phase_history(workflow_id);
CREATE INDEX IF NOT EXISTS idx_approvals_workflow ON approvals(workflow_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status);
CREATE INDEX IF NOT EXISTS idx_design_results_workflow_phase ON design_results(workflow_id, phase);
