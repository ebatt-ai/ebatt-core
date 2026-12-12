/**
 * EBATT-709 Sprint 6 (A4): `getProjectContext` withholds an aged stored pick at read time — the five
 * pick-level price keys are removed, `system.totalPrice`/`system.currencyType` are removed and
 * `priceOnRequest: true` is set; the stored JSON is never rewritten. Recorder D1 (the
 * dc-origin.test.ts pattern): one `first()` returns the row, and `run()` must never be called.
 *
 * No wall clock (A8): the clock is pinned to 2026-11-14, so "2019-2020" is aged and "2026" is fresh.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { getProjectContext } from "../queries";
import type { ProjectContextRow } from "../hydrate";

const NOW_TEXT = "2026-11-14T00:00:00Z";

const PICK_PRICE_KEYS = [
  "estimatedLandedCost",
  "landedCostCurrency",
  "landedCostCurrencyConversion",
  "deliveryCostFactor",
  "priceIndicative",
] as const;

const ORG_SCOPE = { kind: "org", orgId: "org-1", userId: "u-1", role: "owner", projectAccess: "all" } as const;

/** A fully priced stored pick; `withoutPriceKeys` is what the read must return. */
function pricedPick(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    system: {
      id: 709001,
      batteryVoltage: 48,
      chargerAmps: 200,
      batteryCapacityAmpHours: 400,
      chargerEnclosureWidthMm: 600,
      chargerEnclosureDepthMm: 600,
      batteryEnclosureWidthMm: 800,
      batteryEnclosureDepthMm: 700,
      totalPrice: 40425,
      currencyType: "AUD",
    },
    surplusChargingCapacity: 0.87,
    surplusBatteryCapacity: 0.87,
    typicalHeatLoadW: 1200,
    footprintSqMm: 920000,
    genericSystemId: "48V.200A.400Ah",
    estimatedLandedCost: 40425,
    landedCostCurrency: "AUD",
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
    publisherOrgId: "org_ebatt",
    publisherName: "eBatt.ai",
    brandName: "Eltek",
    systemVersion: 1,
    ...overrides,
  };
}

/** The flat snapshot both writers store (dc-persistence.ts:42-56, escalation.ts:37-47). */
function flatSnapshot(pick: Record<string, unknown>): Record<string, unknown> {
  return {
    requirement: { nominalBatteryVoltage: 48, optimumBatteryCapacityAh: 100 },
    cheapest: pick,
    smallest: null,
    candidateCount: 1,
    input: { nominalBatteryVoltage: 48, depthOfDischargePercent: 85 },
    savedAt: "2026-01-01T00:00:00.000Z",
  };
}

/** Minimal valid D1 row with JSON defaults (the dc-system-result.test.ts makeRow shape). */
function makeRow(overrides: Partial<ProjectContextRow> = {}): ProjectContextRow {
  return {
    id: "ctx-1",
    user_id: "user-a",
    name: "Test Project",
    project_code: "PRJ-FAKEID",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    archived_at: null,
    stage: 1,
    stage_statuses_json: "{}",
    project_type: "battery",
    application: null,
    location_json: '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}',
    system_voltage_v: null,
    load_profile_json: '{"presetId":null,"steps":[]}',
    backup_time_minutes: null,
    temperature_range_json: null,
    redundancy: null,
    standards_json: "[]",
    chemistry_preference: null,
    seismic_zone: null,
    ieee485_result_json: null,
    dc_system_result_json: null,
    h2_vent_result_json: null,
    selected_battery_json: '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}',
    shortlist_battery_ids_json: "[]",
    risk_assessment_json: null,
    escalation_status: null,
    escalation_id: null,
    rfq_id: null,
    rfq_status: null,
    manufacturers_invited_json: "[]",
    normalised_quote_ids_json: "[]",
    selected_quote_id: null,
    room_dimensions_json: '{"lengthM":null,"widthM":null,"heightM":null}',
    cabinet_placements_json: "[]",
    clearance_validation_json: null,
    h2_zone_result_json: null,
    layout_artifacts_json: "{}",
    vent_ports_json: "[]",
    ventilation_result_json: null,
    sector_preset: null,
    selected_candidate_index: null,
    placement_overrides_json: null,
    drawing_set_json: null,
    document_register_id: null,
    design_package_id: null,
    compliance_checklist_items_json: "[]",
    hybrid_topology: null,
    hybrid_simulation_id: null,
    hybrid_optimisation_id: null,
    hybrid_selected_design_json: null,
    primary_conversation_id: null,
    pinned_artifact_ids_json: "[]",
    version_label: null,
    parent_version_id: null,
    ...overrides,
  };
}

interface Recorder {
  db: D1Database;
  firsts: () => number;
  runs: () => number;
}

/** D1 recorder: one `first()` returns the row; `run()` is counted so a write would be visible. */
function createRecorderDb(row: ProjectContextRow | null): Recorder {
  let firsts = 0;
  let runs = 0;
  const db = {
    prepare() {
      const stmt = {
        bind() {
          return stmt;
        },
        async first() {
          firsts += 1;
          return row;
        },
        async run() {
          runs += 1;
          return { results: [], success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
  return { db: db as unknown as D1Database, firsts: () => firsts, runs: () => runs };
}

/** Reads one project whose stored JSON is `value` (already serialised). */
async function readStored(value: string | null) {
  const recorder = createRecorderDb(makeRow({ dc_system_result_json: value }));
  const project = await getProjectContext(recorder.db, "ctx-1", ORG_SCOPE);
  return { project, recorder };
}

describe("getProjectContext withholds an aged stored pick (EBATT-709 A4)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW_TEXT));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("1: should withhold an aged flat cheapest and leave every other key unchanged", async () => {
    const stored = flatSnapshot(pricedPick());
    const { project, recorder } = await readStored(JSON.stringify(stored));
    const out = project?.dcSystemResult as Record<string, unknown>;
    const cheapest = out.cheapest as Record<string, unknown>;

    expect(cheapest.priceOnRequest).toBe(true);
    for (const key of PICK_PRICE_KEYS) expect(Object.keys(cheapest)).not.toContain(key);
    expect(Object.keys(cheapest.system as Record<string, unknown>)).not.toContain("totalPrice");
    expect(Object.keys(cheapest.system as Record<string, unknown>)).not.toContain("currencyType");
    // The vintage is still named and the rest of the snapshot is untouched.
    expect(cheapest.dataVintage).toBe("2019-2020");
    expect(out.requirement).toEqual(stored.requirement);
    expect(out.candidateCount).toBe(1);
    expect(out.input).toEqual(stored.input);
    expect(out.savedAt).toBe(stored.savedAt);
    expect(out.smallest).toBeNull();
    expect(recorder.runs()).toBe(0);
    expect(recorder.firsts()).toBe(1);
  });

  it("2: should return a current-vintage stored pick unchanged", async () => {
    const stored = flatSnapshot(pricedPick({ dataVintage: "2026" }));
    const { project } = await readStored(JSON.stringify(stored));
    expect(project?.dcSystemResult).toEqual(stored);
  });

  it("3: should withhold a pick with no dataVintage at runtime (unparseable counts as aged)", async () => {
    const pick = pricedPick();
    delete pick.dataVintage;
    const { project } = await readStored(JSON.stringify(flatSnapshot(pick)));
    const cheapest = (project?.dcSystemResult as Record<string, unknown>).cheapest as Record<string, unknown>;
    expect(cheapest.priceOnRequest).toBe(true);
    for (const key of PICK_PRICE_KEYS) expect(Object.keys(cheapest)).not.toContain(key);
  });

  it("4: should withhold an aged nested recommendation.cheapest at that level too", async () => {
    const stored = {
      requirement: { nominalBatteryVoltage: 48 },
      recommendation: { cheapest: pricedPick(), smallest: pricedPick({ dataVintage: "2026" }) },
    };
    const { project } = await readStored(JSON.stringify(stored));
    const out = project?.dcSystemResult as Record<string, unknown>;
    const recommendation = out.recommendation as Record<string, unknown>;
    const cheapest = recommendation.cheapest as Record<string, unknown>;
    expect(cheapest.priceOnRequest).toBe(true);
    for (const key of PICK_PRICE_KEYS) expect(Object.keys(cheapest)).not.toContain(key);
    expect(Object.keys(cheapest.system as Record<string, unknown>)).not.toContain("totalPrice");
    // The fresh sibling is untouched.
    expect(recommendation.smallest).toEqual(stored.recommendation.smallest);
  });

  it("5: should pass a null, a string, an array or a pickless object through as hydrated", async () => {
    expect((await readStored(null)).project?.dcSystemResult).toBeNull();
    expect((await readStored('"a string"')).project?.dcSystemResult).toBe("a string");
    expect((await readStored("[1,2]")).project?.dcSystemResult).toEqual([1, 2]);
    const pickless = { requirement: { nominalBatteryVoltage: 48 }, candidateCount: 0 };
    expect((await readStored(JSON.stringify(pickless))).project?.dcSystemResult).toEqual(pickless);
  });

  it("6: should never mutate the stored JSON and should read the same twice", async () => {
    const storedJson = JSON.stringify(flatSnapshot(pricedPick()));
    const first = (await readStored(storedJson)).project?.dcSystemResult;
    const second = (await readStored(storedJson)).project?.dcSystemResult;
    expect(second).toEqual(first);
    // The object the caller held is untouched: its price keys are all still there.
    const held = JSON.parse(storedJson) as Record<string, unknown>;
    expect(held).toEqual(JSON.parse(storedJson));
    expect(Object.keys(held.cheapest as Record<string, unknown>)).toContain("estimatedLandedCost");
    expect(JSON.stringify(held)).toBe(storedJson);
  });
});
