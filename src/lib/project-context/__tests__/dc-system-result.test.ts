/**
 * EBATT-330 Sprint 1: persistence plumbing for the DC System Configurator
 * snapshot — camelToColumn mapping, hydrate round-trip, and the Zod boundary.
 * Migration 0070 adds the nullable dc_system_result_json TEXT column; the
 * generic PATCH path serializes it (isJsonColumn === endsWith '_json') with zero
 * route/query changes. Mirrors placement-overrides-chain.test.ts (EBATT-309).
 */
import { describe, it, expect } from 'vitest';
import { hydrate, isJsonColumn, camelToColumn } from '@/lib/project-context/hydrate';
import type { ProjectContextRow } from '@/lib/project-context/hydrate';
import { ProjectContextPatchSchema } from '@/lib/project-context/schemas';

/** Minimal valid D1 row with JSON defaults (mirrors placement-overrides-chain.test.ts). */
function makeRow(overrides: Partial<ProjectContextRow> = {}): ProjectContextRow {
  return {
    id: 'ctx-1',
    user_id: 'user-a',
    name: 'Test Project',
    project_code: 'PRJ-FAKEID',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    archived_at: null,
    stage: 1,
    stage_statuses_json: '{}',
    project_type: 'battery',
    application: null,
    location_json: '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}',
    system_voltage_v: null,
    load_profile_json: '{"presetId":null,"steps":[]}',
    backup_time_minutes: null,
    temperature_range_json: null,
    redundancy: null,
    standards_json: '[]',
    chemistry_preference: null,
    seismic_zone: null,
    ieee485_result_json: null,
    dc_system_result_json: null,
    h2_vent_result_json: null,
    selected_battery_json: '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}',
    shortlist_battery_ids_json: '[]',
    risk_assessment_json: null,
    escalation_status: null,
    escalation_id: null,
    rfq_id: null,
    rfq_status: null,
    manufacturers_invited_json: '[]',
    normalised_quote_ids_json: '[]',
    selected_quote_id: null,
    room_dimensions_json: '{"lengthM":null,"widthM":null,"heightM":null}',
    cabinet_placements_json: '[]',
    clearance_validation_json: null,
    h2_zone_result_json: null,
    layout_artifacts_json: '{}',
    vent_ports_json: '[]',
    ventilation_result_json: null,
    sector_preset: null,
    selected_candidate_index: null,
    placement_overrides_json: null,
    drawing_set_json: null,
    document_register_id: null,
    design_package_id: null,
    compliance_checklist_items_json: '[]',
    hybrid_topology: null,
    hybrid_simulation_id: null,
    hybrid_optimisation_id: null,
    hybrid_selected_design_json: null,
    primary_conversation_id: null,
    pinned_artifact_ids_json: '[]',
    version_label: null,
    parent_version_id: null,
    ...overrides,
  };
}

describe('DC system result persistence chain — EBATT-330 Sprint 1', () => {
  // Write path: the generic PATCH writer serializes the column with no changes
  it('should map dcSystemResult to dc_system_result_json in camelToColumn', () => {
    expect(camelToColumn.dcSystemResult).toBe('dc_system_result_json');
  });

  it('should treat dc_system_result_json as a JSON column', () => {
    expect(isJsonColumn('dc_system_result_json')).toBe(true);
  });

  // hydrate: NULL -> null
  it('should hydrate NULL dc_system_result_json to null', () => {
    expect(hydrate(makeRow()).dcSystemResult).toBeNull();
  });

  // hydrate: object round-trip
  it('should hydrate a populated dc_system_result_json deep-equal to the snapshot', () => {
    const snapshot = {
      requirement: { totalKw: 12.5, voltageV: 48 },
      cheapest: null,
      smallest: null,
      candidateCount: 0,
      input: { loadKw: 10, backupMinutes: 30 },
      savedAt: '2026-07-19T00:00:00Z',
    };
    const context = hydrate(
      makeRow({ dc_system_result_json: JSON.stringify(snapshot) }),
    );
    expect(context.dcSystemResult).toEqual(snapshot);
  });

  it('should hydrate malformed dc_system_result_json to null', () => {
    const context = hydrate(makeRow({ dc_system_result_json: '{not json' }));
    expect(context.dcSystemResult).toBeNull();
  });

  // Zod boundary: patch accepts object
  it('should accept an object dcSystemResult through the strict patch schema', () => {
    expect(
      ProjectContextPatchSchema.safeParse({ dcSystemResult: { any: 'object' } }).success,
    ).toBe(true);
  });

  // Zod boundary: patch accepts null
  it('should accept dcSystemResult: null through the patch schema', () => {
    expect(
      ProjectContextPatchSchema.safeParse({ dcSystemResult: null }).success,
    ).toBe(true);
  });

  // Zod boundary: strict is intact — the new key did not loosen the schema
  it('should still reject an unknown key (strictness preserved)', () => {
    expect(
      ProjectContextPatchSchema.safeParse({ notAField: 1 }).success,
    ).toBe(false);
  });
});
