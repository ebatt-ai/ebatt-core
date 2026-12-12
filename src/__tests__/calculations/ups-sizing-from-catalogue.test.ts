/**
 * EBATT-943 Sprint 4 (SPEC §5 S4 cases 1-5): the catalogue adapter resolves the
 * product through the caller's visibility, reads its module tables by id and
 * delegates to the UPS-1 sizing method. A miss and an invisible row are the same
 * refusal, with no existence signal across tenants.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// The adapter imports a `server-only` module; the stub MUST precede the subject import.
vi.mock("server-only", () => ({}));

const readers = vi.hoisted(() => ({
  getBatteryById: vi.fn(),
  getBatteryModuleTables: vi.fn(),
}));

vi.mock("@/lib/batteries/queries", () => ({ getBatteryById: readers.getBatteryById }));
vi.mock("@/lib/batteries/module-tables", () => ({
  getBatteryModuleTables: readers.getBatteryModuleTables,
}));

import { sizeUpsFromCatalogue, UpsSizingInputError } from "@/lib/calculations/server/ups/sizing-from-catalogue";
import type { BatteryModuleTableRow } from "@/lib/batteries/lithium-module-schemas";
import type { UpsSizingInput } from "@/lib/calculations/shared/ups-schema";
import type { D1Database } from "@/lib/cloudflare-types";
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";

const db = {} as D1Database;

function row(): BatteryModuleTableRow {
  return {
    kind: "CP",
    end_voltage_v: 46,
    duration_minutes: 120,
    value: 2400,
    temperature_c: 25,
    life_basis: "BOL",
  };
}

function found(lithiumModule?: { discharge_temp_min_c: number | null; discharge_temp_max_c: number | null }) {
  return { battery: { lithium_module: lithiumModule }, discharge_rates: {} };
}

function input(overrides: Partial<UpsSizingInput> = {}): UpsSizingInput {
  return {
    batteryId: 42,
    loadKw: 6,
    durationMinutes: 120,
    endVoltageV: 46,
    temperature: 25,
    ...overrides,
  };
}

beforeEach(() => {
  readers.getBatteryById.mockReset();
  readers.getBatteryModuleTables.mockReset();
});

describe("sizeUpsFromCatalogue", () => {
  it("should refuse a missing battery as UpsSizingInputError without reading its tables", async () => {
    readers.getBatteryById.mockResolvedValue(null);

    const result = sizeUpsFromCatalogue(db, EBATT_VISIBILITY, input());

    await expect(result).rejects.toBeInstanceOf(UpsSizingInputError);
    await expect(result).rejects.toThrow("Battery 42 is not available");
    expect(readers.getBatteryModuleTables).not.toHaveBeenCalled();
  });

  it("should refuse when the product has no stored CP table", async () => {
    readers.getBatteryById.mockResolvedValue(found({ discharge_temp_min_c: -10, discharge_temp_max_c: 55 }));
    readers.getBatteryModuleTables.mockResolvedValue([]);

    await expect(sizeUpsFromCatalogue(db, EBATT_VISIBILITY, input())).rejects.toThrow(
      "no CP table is stored for this product",
    );
  });

  it("should check the temperature window before the table", async () => {
    readers.getBatteryById.mockResolvedValue(found({ discharge_temp_min_c: -10, discharge_temp_max_c: 55 }));
    readers.getBatteryModuleTables.mockResolvedValue([]);

    await expect(
      sizeUpsFromCatalogue(db, EBATT_VISIBILITY, input({ temperature: 56 })),
    ).rejects.toThrow("design temperature 56 °C is above the maximum discharge temperature 55 °C");
  });

  it("should resolve with an unchecked window when no module window is stored", async () => {
    readers.getBatteryById.mockResolvedValue(found(undefined));
    readers.getBatteryModuleTables.mockResolvedValue([row()]);

    const result = await sizeUpsFromCatalogue(db, EBATT_VISIBILITY, input());

    expect(result.temperatureBasis.windowCheck).toBe("not-checked");
  });

  it("should size the duty through the catalogue and key the table read on the battery id", async () => {
    readers.getBatteryById.mockResolvedValue(found({ discharge_temp_min_c: -10, discharge_temp_max_c: 55 }));
    readers.getBatteryModuleTables.mockResolvedValue([row()]);

    const result = await sizeUpsFromCatalogue(db, EBATT_VISIBILITY, input());

    expect(result.modules).toBe(4);
    expect(readers.getBatteryById).toHaveBeenCalledWith(db, EBATT_VISIBILITY, 42);
    expect(readers.getBatteryModuleTables).toHaveBeenCalledWith(db, 42);
  });
});
