/**
 * EBATT-309 Sprint 3: persistence chain for manual placement overrides —
 * camelToColumn mapping (T12), hydrate (T13), and the Zod boundary (T14).
 * Migration 0065 adds the nullable placement_overrides_json TEXT column;
 * the generic PATCH path serializes it with zero route/query changes.
 */
import { describe, it, expect } from 'vitest';
import { hydrate, isJsonColumn, camelToColumn } from '@/lib/project-context/hydrate';
import type { ProjectContextRow } from '@/lib/project-context/hydrate';
import {
  placementOverridesSchema,
  ProjectContextPatchSchema,
} from '@/lib/project-context/schemas';

/** Minimal valid D1 row with JSON defaults (mirrors schema-delta-hydrate.test.ts). */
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

describe('placement overrides persistence chain — EBATT-309', () => {
  // T12: the write path serializes without route changes
  it('should map placementOverrides to placement_overrides_json in camelToColumn', () => {
    expect(camelToColumn.placementOverrides).toBe('placement_overrides_json');
  });

  it('should treat placement_overrides_json as a JSON column', () => {
    expect(isJsonColumn('placement_overrides_json')).toBe(true);
  });

  // T13: hydrate
  it('should hydrate a populated placement_overrides_json to the parsed envelope', () => {
    const envelope = { version: 1, entries: { 'rack-1': { x: 1.2, y: 0.914 } } };
    const context = hydrate(
      makeRow({ placement_overrides_json: JSON.stringify(envelope) }),
    );
    expect(context.placementOverrides).toEqual(envelope);
  });

  it('should hydrate NULL placement_overrides_json to null', () => {
    expect(hydrate(makeRow()).placementOverrides).toBeNull();
  });

  it('should hydrate malformed placement_overrides_json to null', () => {
    const context = hydrate(makeRow({ placement_overrides_json: '{not json' }));
    expect(context.placementOverrides).toBeNull();
  });

  // T14: Zod boundary
  it('should accept a valid v1 envelope including x=0 boundary and multiple entries', () => {
    const envelope = {
      version: 1,
      entries: { 'rack-1': { x: 0, y: 0 }, 'rack-2': { x: 1.2, y: 0.914 } },
    };
    expect(placementOverridesSchema.safeParse(envelope).success).toBe(true);
    expect(
      ProjectContextPatchSchema.safeParse({ placementOverrides: envelope }).success,
    ).toBe(true);
  });

  it('should reject version 2, negative x, and non-numeric y', () => {
    expect(
      placementOverridesSchema.safeParse({ version: 2, entries: {} }).success,
    ).toBe(false);
    expect(
      placementOverridesSchema.safeParse({
        version: 1, entries: { 'rack-1': { x: -0.1, y: 0.5 } },
      }).success,
    ).toBe(false);
    expect(
      placementOverridesSchema.safeParse({
        version: 1, entries: { 'rack-1': { x: 0.5, y: 'tall' } },
      }).success,
    ).toBe(false);
  });

  it('should reject extra keys at entry and envelope level and an empty-string rackId key', () => {
    expect(
      placementOverridesSchema.safeParse({
        version: 1, entries: { 'rack-1': { x: 1, y: 2, z: 3 } },
      }).success,
    ).toBe(false);
    expect(
      placementOverridesSchema.safeParse({ version: 1, entries: {}, extra: 1 }).success,
    ).toBe(false);
    expect(
      placementOverridesSchema.safeParse({
        version: 1, entries: { '': { x: 1, y: 2 } },
      }).success,
    ).toBe(false);
  });

  it('should accept placementOverrides: null through the patch schema', () => {
    expect(
      ProjectContextPatchSchema.safeParse({ placementOverrides: null }).success,
    ).toBe(true);
    expect(
      ProjectContextPatchSchema.safeParse({
        placementOverrides: { version: 1 },
      }).success,
    ).toBe(false);
  });
});
