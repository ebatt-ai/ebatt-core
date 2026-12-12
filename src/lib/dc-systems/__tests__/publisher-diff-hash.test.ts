/**
 * Publisher preview hash tests (EBATT-671 Sprint 4, spec Sprint 2 case 14 as
 * deferred by drift 4; plan H1–H5): SHA-256 over a sorted, array-canonical
 * form, so live-row order and object key order cannot cause a spurious stale
 * 409 and `unchanged` never moves the hash.
 */
import { describe, expect, it } from "vitest";
import { hashPublisherDiff, type PublisherDiff } from "../publisher-diff";
import { parsePublisherDcSystemRow, type PublisherDcSystemRow } from "../publisher-rows";

const BASE_ROW = {
  system_code: "PB-1",
  battery_voltage: 48,
  charger_amps: 100,
  battery_capacity_amp_hours: 200,
  charger_enclosure_height_mm: 2100,
  charger_enclosure_width_mm: 800,
  charger_enclosure_depth_mm: 800,
  charger_enclosure_description: "Floor-standing",
  battery_enclosure_height_mm: 2100,
  battery_enclosure_width_mm: 1200,
  battery_enclosure_depth_mm: 800,
  battery_enclosure_description: "Battery cabinet",
  charger_input_supply: 3,
  charger_input_mcb_poles_count: 3,
  charger_input_mcb_poles_rating: 32,
  vendor_description: "Kereru Power",
  country_of_origin: "New Zealand",
  origin_lat_lng: "1.342051, 103.942513",
  total_price: 1000,
  currency_type: "AUD",
};

const parsedRow = (overrides: Record<string, unknown> = {}): PublisherDcSystemRow => {
  const result = parsePublisherDcSystemRow({ ...BASE_ROW, ...overrides });
  if (result.errors.length > 0) throw new Error(JSON.stringify(result.errors));
  return result.rows[0];
};

const empty = (): PublisherDiff => ({ new: [], changed: [], unchanged: [], withdrawn: [] });

const diffWithNew = (codes: string[], row = parsedRow()): PublisherDiff => ({
  ...empty(),
  new: codes.map((systemCode) => ({ systemCode, version: 1, row })),
});

const HEX_64 = /^[0-9a-f]{64}$/;

describe("hashPublisherDiff (EBATT-671 Sprint 4)", () => {
  it("H1: is 64 lower-case hex characters and stable across calls", async () => {
    const diff = diffWithNew(["PB-A", "PB-B"]);
    const first = await hashPublisherDiff(diff, "2026");
    const second = await hashPublisherDiff(diff, "2026");
    expect(first).toMatch(HEX_64);
    expect(second).toBe(first);
  });

  it("H2: changes with a row field, the vintage or a withdrawn id", async () => {
    const base = await hashPublisherDiff(diffWithNew(["PB-A"]), "2026");
    const fieldChanged = await hashPublisherDiff(
      diffWithNew(["PB-A"], parsedRow({ battery_capacity_amp_hours: 250 })),
      "2026",
    );
    const vintageChanged = await hashPublisherDiff(diffWithNew(["PB-A"]), "2025");
    const withdrawnOne = await hashPublisherDiff(
      { ...empty(), withdrawn: [{ systemCode: "PB-X", id: 1, version: 1 }] },
      "2026",
    );
    const withdrawnTwo = await hashPublisherDiff(
      { ...empty(), withdrawn: [{ systemCode: "PB-X", id: 2, version: 1 }] },
      "2026",
    );
    expect(fieldChanged).not.toBe(base);
    expect(vintageChanged).not.toBe(base);
    expect(withdrawnTwo).not.toBe(withdrawnOne);
  });

  it("H3: unchanged does not affect the hash", async () => {
    const withoutUnchanged = await hashPublisherDiff(diffWithNew(["PB-A"]), "2026");
    const withUnchanged = await hashPublisherDiff(
      { ...diffWithNew(["PB-A"]), unchanged: ["PB-Z", "PB-Y"] },
      "2026",
    );
    expect(withUnchanged).toBe(withoutUnchanged);
  });

  it("H4: the same diff in a different entry order gives the same hash", async () => {
    const row = parsedRow();
    const forward: PublisherDiff = {
      new: [
        { systemCode: "PB-A", version: 1, row },
        { systemCode: "PB-B", version: 2, row },
      ],
      changed: [],
      unchanged: [],
      withdrawn: [
        { systemCode: "PB-C", id: 10, version: 1 },
        { systemCode: "PB-D", id: 11, version: 1 },
      ],
    };
    const reversed: PublisherDiff = {
      ...forward,
      new: [...forward.new].reverse(),
      withdrawn: [...forward.withdrawn].reverse(),
    };
    expect(await hashPublisherDiff(reversed, "2026")).toBe(
      await hashPublisherDiff(forward, "2026"),
    );
  });

  it("H5: a row with the same values in a different key order gives the same hash", async () => {
    const row = parsedRow();
    const reordered = Object.fromEntries(
      Object.entries(row).reverse(),
    ) as PublisherDcSystemRow;
    const first = await hashPublisherDiff(diffWithNew(["PB-A"], row), "2026");
    const second = await hashPublisherDiff(diffWithNew(["PB-A"], reordered), "2026");
    expect(second).toBe(first);
  });
});
