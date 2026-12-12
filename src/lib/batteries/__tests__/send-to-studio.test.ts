/**
 * EBATT-331 Sprint 1 — spec §5 Sprint-1 cases 1–11. Node env; sessionStorage
 * stubbed via vi.stubGlobal (Map-backed + throwing variants). TTL is tested
 * through the injectable `nowMs` parameter, never fake timers. Mirrors
 * src/lib/dc-systems/__tests__/send-to-studio.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PickerBattery } from "@/lib/batteries/schemas";
import type { SelectionResult } from "@/lib/batteries/selection-schemas";
import {
  BATTERY_SEND_STORAGE_KEY,
  BATTERY_SEND_TTL_MS,
  batterySendFormFields,
  buildBatterySendPayload,
  readBatterySendPayload,
  writeBatterySendPayload,
} from "../send-to-studio";

/** A complete PickerBattery with a numeric catalog id and known dims. */
function mkPickerBattery(overrides: Partial<PickerBattery> = {}): PickerBattery {
  return {
    id: 42,
    source: "catalog",
    manufacturer: "Acme",
    model_name: "AX-750",
    product_range: null,
    chemistry: "VRLA",
    nominal_voltage: 2,
    cell_count: 1,
    nominal_capacity_ah: 750,
    weight_kg: null,
    dimensions: { length_mm: 170, width_mm: 200, height_mm: 230 },
    design_life_years: null,
    ...overrides,
  };
}

/** A minimal SelectionResult whose recommendation (or first alternative) has
 *  `battery.id === rankedId` and `configuration.totalUnits === totalUnits`.
 *  Confined `as unknown as SelectionResult` (F1) — populates only the fields
 *  `matchRankedCount` reads, never `any`. */
function mkSelection(
  rankedId: number,
  totalUnits: number,
  opts: { asAlternative?: boolean } = {},
): SelectionResult {
  const ranked = { battery: { id: rankedId }, configuration: { totalUnits } };
  const shape = opts.asAlternative
    ? { recommendation: null, alternatives: [ranked] }
    : { recommendation: ranked, alternatives: [] };
  return shape as unknown as SelectionResult;
}

let store: Map<string, string>;

/** Seed a raw (possibly malformed) payload directly, bypassing the writer. */
function seed(raw: unknown): void {
  store.set(BATTERY_SEND_STORAGE_KEY, JSON.stringify(raw));
}

beforeEach(() => {
  store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string): string | null => store.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      store.set(key, value);
    },
    removeItem: (key: string): void => {
      store.delete(key);
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildBatterySendPayload (EBATT-331 Sprint 1)", () => {
  it("maps battery dimensions by axis: width_mm→widthMm, length_mm→depthMm, height_mm→heightMm, nominal_voltage→nominalVoltageV", () => {
    const battery = mkPickerBattery({
      dimensions: { length_mm: 170, width_mm: 200, height_mm: 230 },
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      model_name: "GX-100",
      manufacturer: "Beta",
      chemistry: "LiFePO4",
    });
    const data = buildBatterySendPayload(battery, 48, null);
    expect(data.battery.widthMm).toBe(200);
    expect(data.battery.depthMm).toBe(170);
    expect(data.battery.heightMm).toBe(230);
    expect(data.battery.nominalVoltageV).toBe(12);
    expect(data.battery.model).toBe("GX-100");
    expect(data.battery.manufacturer).toBe("Beta");
    expect(data.battery.chemistry).toBe("LiFePO4");
    expect(data.battery.capacityAh).toBe(100);
    expect(data.systemVoltageV).toBe(48);
  });

  it("uses the engine block count when the recommendation battery id matches", () => {
    const battery = mkPickerBattery({ id: 42, nominal_voltage: 2 });
    const data = buildBatterySendPayload(battery, 48, mkSelection(42, 17));
    expect(data.battery.count).toBe(17);
  });

  it("uses the block count from a matching alternative when there is no recommendation", () => {
    const battery = mkPickerBattery({ id: 42, nominal_voltage: 2 });
    const data = buildBatterySendPayload(battery, 48, mkSelection(42, 9, { asAlternative: true }));
    expect(data.battery.count).toBe(9);
  });

  it("derives the series-string count when selection is null: round(48 / 2) === 24", () => {
    const battery = mkPickerBattery({ nominal_voltage: 2 });
    const data = buildBatterySendPayload(battery, 48, null);
    expect(data.battery.count).toBe(24);
  });

  it("derives the series-string count when the battery id is a string (user battery) even with a selection present", () => {
    const battery = mkPickerBattery({ id: "user-99", source: "user", nominal_voltage: 2 });
    // Selection ranks id 42 — the string-id battery cannot match, so it falls
    // through to series derivation round(48 / 2) === 24.
    const data = buildBatterySendPayload(battery, 48, mkSelection(42, 17));
    expect(data.battery.count).toBe(24);
  });

  it("clamps a raw count above MAX_DESIGN_BATTERY_COUNT to 2000, and yields 1 when nominal voltage is 0", () => {
    const high = buildBatterySendPayload(mkPickerBattery({ nominal_voltage: 2 }), 5000, null);
    expect(high.battery.count).toBe(2000); // round(5000 / 2) === 2500 → clamped
    const zero = buildBatterySendPayload(mkPickerBattery({ nominal_voltage: 0 }), 48, null);
    expect(zero.battery.count).toBe(1); // nominalVoltage ≤ 0 → 1
  });
});

describe("writeBatterySendPayload / readBatterySendPayload (EBATT-331 Sprint 1)", () => {
  it("round-trips write → read exactly, and a second read returns null (key removed)", () => {
    const data = buildBatterySendPayload(mkPickerBattery(), 48, null);
    expect(writeBatterySendPayload(data)).toBe(true);
    const first = readBatterySendPayload();
    expect(first).not.toBeNull();
    expect(first?.version).toBe(1);
    expect(typeof first?.savedAt).toBe("number");
    expect(first?.battery).toEqual(data.battery);
    expect(first?.systemVoltageV).toBe(data.systemVoltageV);
    expect(store.has(BATTERY_SEND_STORAGE_KEY)).toBe(false);
    expect(readBatterySendPayload()).toBeNull();
  });

  it("returns null and removes the key when savedAt is older than 30 minutes", () => {
    const savedAt = 1_000_000;
    seed({
      version: 1,
      savedAt,
      systemVoltageV: 48,
      battery: {
        model: "AX-750", manufacturer: "Acme", chemistry: "VRLA", capacityAh: 750,
        widthMm: 200, depthMm: 170, heightMm: 230, nominalVoltageV: 2, count: 24,
      },
    });
    expect(readBatterySendPayload(savedAt + BATTERY_SEND_TTL_MS + 1)).toBeNull();
    expect(store.has(BATTERY_SEND_STORAGE_KEY)).toBe(false);
  });

  it("rejects wrong version, missing battery, and a non-numeric dim/count — key removed each time", () => {
    const validBattery = {
      model: "AX-750", manufacturer: "Acme", chemistry: "VRLA", capacityAh: 750,
      widthMm: 200, depthMm: 170, heightMm: 230, nominalVoltageV: 2, count: 24,
    };
    const cases: unknown[] = [
      { version: 2, savedAt: 5, systemVoltageV: 48, battery: validBattery },
      { version: 1, savedAt: 5, systemVoltageV: 48 },
      {
        version: 1, savedAt: 5, systemVoltageV: 48,
        battery: { ...validBattery, widthMm: "200" },
      },
    ];
    for (const raw of cases) {
      seed(raw);
      expect(readBatterySendPayload(10)).toBeNull();
      expect(store.has(BATTERY_SEND_STORAGE_KEY)).toBe(false);
    }
  });

  it("never throws on a throwing storage: write returns false, read returns null", () => {
    const boom = (): never => {
      throw new Error("sessionStorage unavailable");
    };
    vi.stubGlobal("sessionStorage", { getItem: boom, setItem: boom, removeItem: boom });
    const data = buildBatterySendPayload(mkPickerBattery(), 48, null);
    expect(writeBatterySendPayload(data)).toBe(false);
    expect(readBatterySendPayload()).toBeNull();
  });
});

describe("batterySendFormFields (EBATT-331 Sprint 1)", () => {
  it("returns designMode 'cabinet' and stringified dims/count/voltage", () => {
    const data = buildBatterySendPayload(mkPickerBattery({ nominal_voltage: 2 }), 48, null);
    const payload = { version: 1 as const, savedAt: 1_000_000, ...data };
    const fields = batterySendFormFields(payload);
    expect(fields).toEqual({
      designMode: "cabinet",
      batteryWidth: "200",
      batteryDepth: "170",
      batteryHeight: "230",
      batteryCount: "24",
      batteryNominalVoltage: "2",
      batteryVoltageSource: { kind: "catalog", catalogV: 2 },
      batteryId: "42",
      batteryModel: "AX-750",
      batteryManufacturer: "Acme",
      batteryChemistry: "VRLA",
    });
  });

  it("should carry the hand-off chemistry into the form patch (EBATT-820 T1)", () => {
    const payload = { version: 1 as const, savedAt: 1_000_000, ...buildBatterySendPayload(mkPickerBattery(), 48, null) };
    expect(batterySendFormFields(payload).batteryChemistry).toBe("VRLA");
  });

  it.each<[string, (battery: Record<string, unknown>) => void]>([
    ["an empty string", (battery) => { battery.chemistry = ""; }],
    ["an absent key", (battery) => { delete battery.chemistry; }],
  ])("should yield batteryChemistry undefined for %s (EBATT-820 T2)", (_label, mangle) => {
    const payload = { version: 1 as const, savedAt: 1_000_000, ...buildBatterySendPayload(mkPickerBattery(), 48, null) };
    const battery = { ...payload.battery } as Record<string, unknown>;
    mangle(battery);
    const stale = { ...payload, battery } as unknown as Parameters<typeof batterySendFormFields>[0];
    expect(batterySendFormFields(stale).batteryChemistry).toBeUndefined();
  });
});

describe("BATTID hand-off identity (EBATT-635 Sprint 2)", () => {
  const asPayload = (
    data: ReturnType<typeof buildBatterySendPayload>,
  ): Parameters<typeof batterySendFormFields>[0] => ({
    version: 1 as const,
    savedAt: 1_000_000,
    ...data,
  });

  it("should put a string catalogue id on the payload when PickerBattery.id is a number", () => {
    expect(buildBatterySendPayload(mkPickerBattery({ id: 7 }), 48, null).battery.id).toBe("7");
    const user = buildBatterySendPayload(mkPickerBattery({ id: "ub-1", source: "user" }), 48, null);
    expect("id" in user.battery).toBe(false);
  });

  it("should return the identity with the form patch when the payload names a battery", () => {
    const fields = batterySendFormFields(asPayload(buildBatterySendPayload(mkPickerBattery({ id: 7 }), 48, null)));
    expect(fields).toMatchObject({ batteryId: "7", batteryModel: "AX-750", batteryManufacturer: "Acme" });
    const user = batterySendFormFields(
      asPayload(buildBatterySendPayload(mkPickerBattery({ id: "ub-1", source: "user" }), 48, null)),
    );
    expect(user.batteryId).toBeUndefined();
    expect(user).toMatchObject({ batteryModel: "AX-750", batteryManufacturer: "Acme" });
  });

  it("should drop a non-string id when a stored payload carries one (D-S2-1)", () => {
    const data = buildBatterySendPayload(mkPickerBattery(), 48, null);
    const stale = asPayload({ ...data, battery: { ...data.battery, id: 7 as unknown as string } });
    expect(batterySendFormFields(stale).batteryId).toBeUndefined();
  });
});
