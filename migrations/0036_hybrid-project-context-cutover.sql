-- EBATT-223 Sprint 4: Hybrid simulations cutover to project_contexts
-- Adds nullable project_context_id (shadow-write window: 30 days), partial index,
-- and a best-effort backfill via user_id + created_at heuristic.
-- doc_register CHECK extension is intentionally omitted (pre-baked on prod via ebatt-users-v3 import, commit 41caf0c8).

ALTER TABLE hybrid_simulations
  ADD COLUMN project_context_id TEXT REFERENCES project_contexts(id);

CREATE INDEX idx_hybrid_simulations_project_context
  ON hybrid_simulations(project_context_id)
  WHERE project_context_id IS NOT NULL;

UPDATE hybrid_simulations
   SET project_context_id = (
     SELECT pc.id
       FROM project_contexts pc
      WHERE pc.user_id = (SELECT pw.user_id FROM project_workflows pw WHERE pw.id = hybrid_simulations.project_workflow_id)
        AND pc.created_at <= hybrid_simulations.created_at
      ORDER BY pc.created_at DESC
      LIMIT 1
   )
 WHERE project_context_id IS NULL
   AND project_workflow_id IS NOT NULL;
