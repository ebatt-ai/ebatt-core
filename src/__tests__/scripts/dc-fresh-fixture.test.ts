/**
 * EBATT-703 Sprint 1: the pure parts of the probe fixture helper (A3.4). No local D1 file is
 * needed — `buildCloneInsertSql` is SQL text and `currentVintage` is a clock read.
 */
import { describe, expect, it } from "vitest";

import { buildCloneInsertSql, currentVintage } from "../../../scripts/lib/dc-fresh-fixture";
import { openSqlite } from "../../../scripts/lib/local-d1-sqlite";

const COLUMNS = ["id", "data_vintage", "total_price", "price_minor", "battery_voltage"] as const;

describe("currentVintage", () => {
  it("should return the UTC year", () => {
    expect(currentVintage(new Date("2026-11-14T00:00:00Z"))).toBe("2026");
    expect(currentVintage(new Date("2027-01-01T00:00:00Z"))).toBe("2027");
  });
});

describe("buildCloneInsertSql", () => {
  it("should copy every other column, and set id, vintage, price and price_minor", () => {
    expect(
      buildCloneInsertSql(COLUMNS, { id: 703101, templateId: 12956, totalPrice: 1 }, "2026"),
    ).toBe(
      'INSERT INTO dc_systems ("id", "data_vintage", "total_price", "price_minor", ' +
        '"battery_voltage") SELECT 703101, \'2026\', 1, 100, "battery_voltage" ' +
        "FROM dc_systems WHERE id = 12956",
    );
  });

  it("should round price_minor from a fractional total", () => {
    expect(
      buildCloneInsertSql(COLUMNS, { id: 703112, templateId: 12622, totalPrice: 26578.05 }, "2026"),
    ).toContain("SELECT 703112, '2026', 26578.05, 2657805, \"battery_voltage\"");
  });

  it("should reject an id outside the probe-owned range", () => {
    expect(() =>
      buildCloneInsertSql(COLUMNS, { id: 12956, templateId: 10775, totalPrice: 1 }, "2026"),
    ).toThrow(/outside the probe-owned range 703100-703199/);
  });

  it("should reject a clone that copies itself", () => {
    expect(() =>
      buildCloneInsertSql(COLUMNS, { id: 703101, templateId: 703101, totalPrice: 1 }, "2026"),
    ).toThrow(/invalid template id 703101/);
  });

  // EBATT-709 Sprint 4 — the optional battery-depth override (spec case 5).
  const COLUMNS_WITH_DEPTH = [
    "id",
    "battery_enclosure_depth_mm",
    "data_vintage",
    "total_price",
    "price_minor",
  ] as const;

  it("should set an overridden battery_enclosure_depth_mm in its column position", () => {
    expect(
      buildCloneInsertSql(
        COLUMNS_WITH_DEPTH,
        { id: 703142, templateId: 12622, totalPrice: 2500, batteryEnclosureDepthMm: 700 },
        "2026",
      ),
    ).toBe(
      'INSERT INTO dc_systems ("id", "battery_enclosure_depth_mm", "data_vintage", ' +
        '"total_price", "price_minor") SELECT 703142, 700, \'2026\', 2500, 250000 ' +
        "FROM dc_systems WHERE id = 12622",
    );
  });

  it("should copy battery_enclosure_depth_mm from the template when it is not overridden", () => {
    expect(
      buildCloneInsertSql(
        COLUMNS_WITH_DEPTH,
        { id: 703142, templateId: 12622, totalPrice: 2500 },
        "2026",
      ),
    ).toContain('SELECT 703142, "battery_enclosure_depth_mm", \'2026\', 2500, 250000');
  });

  it.each([0, -700, 700.5])(
    "should reject a batteryEnclosureDepthMm of %s",
    (batteryEnclosureDepthMm) => {
      expect(() =>
        buildCloneInsertSql(
          COLUMNS_WITH_DEPTH,
          { id: 703142, templateId: 12622, totalPrice: 2500, batteryEnclosureDepthMm },
          "2026",
        ),
      ).toThrow(/positive integer batteryEnclosureDepthMm/);
    },
  );

  // EBATT-717 Sprint 1 (spec test 10): since 0104 a custodian template carries EBATT-DCSC-<id>;
  // two clones at the same version must insert with a NULL code or they collide under 0090's index.
  it("should insert clones with a NULL system_code under 0090's partial unique index", () => {
    const columns = [
      "id",
      "publisher_org_id",
      "system_code",
      "version",
      "data_vintage",
      "total_price",
      "price_minor",
    ];
    const db = openSqlite(":memory:");
    try {
      db.exec(`CREATE TABLE dc_systems (id INTEGER PRIMARY KEY, publisher_org_id TEXT,
        system_code TEXT, version INTEGER NOT NULL DEFAULT 1, data_vintage TEXT,
        total_price REAL, price_minor INTEGER);
        CREATE UNIQUE INDEX idx_dc_systems_publisher_code_version
          ON dc_systems(publisher_org_id, system_code, version) WHERE system_code IS NOT NULL;
        INSERT INTO dc_systems (id, publisher_org_id, system_code, version, data_vintage,
          total_price, price_minor) VALUES (12956, 'org_ebatt', 'EBATT-DCSC-12956', 1, '2024',
          1000, 100000);`);
      const first = buildCloneInsertSql(columns, { id: 703101, templateId: 12956, totalPrice: 1 }, "2026");
      expect(first).toContain('SELECT 703101, "publisher_org_id", NULL, "version", \'2026\', 1, 100');
      db.exec(first);
      db.exec(buildCloneInsertSql(columns, { id: 703102, templateId: 12956, totalPrice: 2 }, "2026"));
      const clones = db
        .prepare("SELECT id, system_code FROM dc_systems WHERE id IN (703101, 703102) ORDER BY id")
        .all()
        .map((row) => ({ ...row }));
      expect(clones).toEqual([
        { id: 703101, system_code: null },
        { id: 703102, system_code: null },
      ]);
    } finally {
      db.close();
    }
  });
});
