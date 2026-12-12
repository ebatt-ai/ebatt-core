/**
 * EBATT-926 Sprint 1: the draft-project rule. `DEFAULT_PROJECT_NAME` is the name
 * ensureDefaultProject gives its draft; the default-project reuse lookup keys on it.
 * `DRAFT_IS_EMPTY_SQL` is a correlated predicate over the unaliased project_contexts
 * table, so the default-claim UPDATE can interpolate it unchanged (Sprint 2's project
 * list will also interpolate it).
 *
 * The doc_register branch names `dd.org_id` deliberately: the org-scope guard forbids an
 * unscoped read of an org-owned table, the platform-annotation cap is 0, and `IS` is
 * SQLite's null-safe equality (legacy NULL/NULL still counts; another org's doc does not).
 */
export const DEFAULT_PROJECT_NAME = "My First Battery Project";

export const DRAFT_IS_EMPTY_SQL = `(
  project_contexts.system_voltage_v IS NULL
  AND project_contexts.backup_time_minutes IS NULL
  AND project_contexts.application IS NULL
  AND project_contexts.chemistry_preference IS NULL
  AND project_contexts.sizing_inputs_json IS NULL
  AND project_contexts.ieee485_result_json IS NULL
  AND project_contexts.load_profile_json = '{"presetId":null,"steps":[]}'
  AND NOT EXISTS (
    SELECT 1 FROM ai_threads dt
     WHERE dt.project_context_id = project_contexts.id AND dt.total_turns > 0
  )
  AND NOT EXISTS (
    SELECT 1 FROM doc_register dd
     WHERE dd.project_id = project_contexts.id
       AND dd.tenant_id = project_contexts.tenant_id
       AND dd.org_id IS project_contexts.org_id
  )
)`;
