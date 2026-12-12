-- migrations/0078_project-context-derived-stage-statuses.sql
-- EBATT-545 (programme zero-reentry-2026-09, item P13; PRD decision D5; #1136).
-- Phase status is derived on read from evidence and never persisted. From this release
-- nothing writes stage_statuses_json; this clears what earlier code wrote, including the
-- derived back-fill that client saves spread back (#1136). The column stays: an older
-- Worker still running during the deploy reads and writes it.
--
-- layout_basis_json  the IEEE 485 result and battery selection a saved layout was generated
--                    against: json_array(NULLIF(ieee485_result_json,'null'),
--                    NULLIF(selected_battery_json,'null')). Written only by
--                    patchProjectContext on a cabinetPlacements write; on read the layout is
--                    stale when it differs from the current pair (EBATT-248 under D5).
--                    Evidence, not a status. NULL = no saved layout, or never stamped.
ALTER TABLE project_contexts ADD COLUMN layout_basis_json TEXT;

-- 1. A layout already marked stale stays stale until its next save.
UPDATE project_contexts
   SET layout_basis_json = json_array('stale-before-0078')
 WHERE (CASE WHEN json_valid(cabinet_placements_json)
             THEN json_array_length(cabinet_placements_json) ELSE 0 END) > 0
   AND (CASE WHEN json_valid(stage_statuses_json)
             THEN json_extract(stage_statuses_json, '$."9"') END) = 'stale';

-- 2. Every other saved layout stands on today's sizing and battery selection.
UPDATE project_contexts
   SET layout_basis_json = json_array(NULLIF(ieee485_result_json, 'null'),
                                      NULLIF(selected_battery_json, 'null'))
 WHERE layout_basis_json IS NULL
   AND (CASE WHEN json_valid(cabinet_placements_json)
             THEN json_array_length(cabinet_placements_json) ELSE 0 END) > 0;

-- 3. D5: clear every stored stage-status map.
UPDATE project_contexts SET stage_statuses_json = '{}' WHERE stage_statuses_json != '{}';
