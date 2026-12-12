/**
 * EBATT-245 Sprint 3: D1 row → ProjectContext hydration for the Design
 * Studio schema delta columns (vent_ports_json, ventilation_result_json,
 * sector_preset, drawing_set_json). The hydrate.ts additions themselves
 * landed in Sprint 1 (08d84cc9); this suite locks in their behaviour.
 */
import { describe, it, expect } from 'vitest';
import { camelToColumn, hydrate, isJsonColumn } from '@/lib/project-context/hydrate';
import { ProjectContextPatchSchema, studioSelectionSchema } from '@/lib/project-context/schemas';
import type { ProjectContextRow } from '@/lib/project-context/hydrate';

/** Minimal valid D1 row with JSON defaults (mirrors queries.test.ts). */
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

describe('hydrate — EBATT-245 schema delta columns', () => {
  // Case 1: migration default '[]' hydrates to an empty array
  it('should hydrate the default vent_ports_json "[]" to ventPorts: []', () => {
    const context = hydrate(makeRow());
    expect(context.ventPorts).toEqual([]);
  });

  // Case 2: null columns hydrate to null
  it('should hydrate null ventilation_result_json, drawing_set_json and sector_preset to null', () => {
    const context = hydrate(makeRow());
    expect(context.ventilationResult).toBeNull();
    expect(context.drawingSet).toBeNull();
    expect(context.sectorPreset).toBeNull();
  });

  // Case 3: populated vent_ports_json round-trips through JSON.parse
  it('should round-trip a populated vent_ports_json', () => {
    const ports = [
      { id: 'port-1', wall: 'north', offset: 0.5, type: 'inlet', heightM: 0.3 },
      { id: 'port-2', wall: 'south', offset: 2, type: 'outlet' },
    ];
    const context = hydrate(makeRow({ vent_ports_json: JSON.stringify(ports) }));
    expect(context.ventPorts).toEqual(ports);
  });

  // Case 4: sector_preset is a plain TEXT column, not auto-serialized JSON
  it('should not treat sector_preset as a JSON column', () => {
    expect(isJsonColumn('sector_preset')).toBe(false);
    expect(isJsonColumn('vent_ports_json')).toBe(true);
    const context = hydrate(makeRow({ sector_preset: 'telecom' }));
    expect(context.sectorPreset).toBe('telecom');
  });

  // Case 5: drawing_set_json round-trips a full DrawingSetRef
  it('should round-trip a full DrawingSetRef through drawing_set_json', () => {
    const drawingSet = {
      floorDocId: 'doc-floor-1',
      elevationDocId: 'doc-elev-1',
      floor3dDocId: 'doc-3d-1',
      generatedAt: '2026-06-12T00:00:00Z',
      inputsHash: 'abc123',
    };
    const context = hydrate(
      makeRow({ drawing_set_json: JSON.stringify(drawingSet) }),
    );
    expect(context.drawingSet).toEqual(drawingSet);
  });

  // EBATT-296 case 4: selected_candidate_index is a plain INTEGER column
  // (not JSON) that round-trips 1:1 through hydrate; NULL → null.
  it('should not treat selected_candidate_index as a JSON column', () => {
    expect(isJsonColumn('selected_candidate_index')).toBe(false);
  });

  it('should hydrate selected_candidate_index 3 → selectedCandidateIndex 3, NULL → null', () => {
    expect(hydrate(makeRow({ selected_candidate_index: 3 })).selectedCandidateIndex).toBe(3);
    expect(hydrate(makeRow({ selected_candidate_index: null })).selectedCandidateIndex).toBeNull();
  });
});

/** EBATT-541 §3.1: the XL Outdoor 44U + Data Centre selection (J5). */
const J5 = {
  designMode: 'cabinet',
  cabinetMode: 'library',
  cabinetId: 'cab-telecom-xl',
  clearancePreset: 'data_centre',
  clearancesMm: { aboveTerminals: 300, rear: 50, side: 50, betweenBlocks: 15, shelfThickness: 10 },
  customCabinetMm: null,
  includeCharger: false,
  rackFrameId: null,
  seismicRequirement: null,
} as const;

const VALID_CUSTOM_CABINET = { width: 800, depth: 600, height: 2000, wallThickness: 3, compartments: 1 };

describe('EBATT-541 studio_selection_json', () => {
  // Case 1: the column is mapped and serialised as JSON by the generic PATCH path
  it('should map studioSelection to the studio_selection_json JSON column', () => {
    expect(camelToColumn.studioSelection).toBe('studio_selection_json');
    expect(isJsonColumn('studio_selection_json')).toBe(true);
  });

  // Case 2: a stored selection round-trips through hydrate
  it('should hydrate a stored studio_selection_json to the saved selection', () => {
    const context = hydrate(makeRow({ studio_selection_json: JSON.stringify(J5) }));
    expect(context.studioSelection).toEqual(J5);
  });

  // Case 3: NULL, a pre-0077 row without the key, and malformed JSON all hydrate to null
  it.each([
    ['a NULL column', makeRow({ studio_selection_json: null })],
    ['a row without the column', makeRow()],
    ['malformed JSON', makeRow({ studio_selection_json: '{bad' })],
  ])('should hydrate %s to studioSelection null', (_label, row) => {
    expect(hydrate(row).studioSelection).toBeNull();
  });

  // Case 4: valid library and custom-cabinet selections are accepted
  it('should accept the J5 library selection and a custom-cabinet seismic selection', () => {
    expect(studioSelectionSchema.safeParse(J5).success).toBe(true);
    const custom = {
      ...J5,
      cabinetMode: 'custom',
      customCabinetMm: VALID_CUSTOM_CABINET,
      seismicRequirement: 'IEEE 693 High',
    };
    expect(studioSelectionSchema.safeParse(custom).success).toBe(true);
  });

  // Case 5: out-of-range, unknown-enum and extra-key selections are rejected
  it.each([
    ['an unknown designMode', { ...J5, designMode: 'x' }],
    ['an unknown clearancePreset', { ...J5, clearancePreset: 'bogus' }],
    ['a negative clearance', { ...J5, clearancesMm: { ...J5.clearancesMm, rear: -1 } }],
    ['a clearance above 1000 mm', { ...J5, clearancesMm: { ...J5.clearancesMm, rear: 1001 } }],
    ['an extra top-level key', { ...J5, extra: 1 }],
    ['an extra key inside clearancesMm', { ...J5, clearancesMm: { ...J5.clearancesMm, extra: 1 } }],
    [
      'a fractional compartment count',
      { ...J5, cabinetMode: 'custom', customCabinetMm: { ...VALID_CUSTOM_CABINET, compartments: 1.5 } },
    ],
    ['an unknown seismic class', { ...J5, seismicRequirement: 'Zone 9' }],
    ['an empty cabinetId', { ...J5, cabinetId: '' }],
  ])('should reject a selection with %s', (_label, selection) => {
    expect(studioSelectionSchema.safeParse(selection).success).toBe(false);
  });

  // Case 6: the strict patch schema carries the key, nullable, and keeps nested strictness
  it('should accept studioSelection J5 or null in a project PATCH and reject an extra key', () => {
    expect(ProjectContextPatchSchema.safeParse({ studioSelection: J5 }).success).toBe(true);
    expect(ProjectContextPatchSchema.safeParse({ studioSelection: null }).success).toBe(true);
    expect(ProjectContextPatchSchema.safeParse({ studioSelection: { ...J5, extra: 1 } }).success).toBe(false);
  });
});
