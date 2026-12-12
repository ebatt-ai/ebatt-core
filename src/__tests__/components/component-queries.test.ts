/**
 * EBATT-570 Sprint 3: rowToComponentInput + tenant-scoped reads (spec §5
 * Sprint 3 cases 1-8); Sprint 6: admin write side (spec §5 Sprint 6 cases 7-9). D1 is a plain recorder (dc-systems queries.test.ts
 * precedent): it proves the SQL text and binds, not D1 execution.
 * EBATT-580 Sprint 3: upsert write path (spec §5 Sprint 3 cases 1-6).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  canWriteComponent, getComponentById, getComponentsByIds, listComponents, MAX_IDS_PER_LOOKUP,
  resolveManufacturerId, updateComponentAdminFields, UPDATE_COLUMNS, upsertComponent, WRITE_COLUMNS,
} from "@/lib/components/queries";
import { componentCreateSchema, type ComponentCreate } from "@/lib/components/schemas";
import { COMPONENT_RATING_COLUMNS, POWER_COMPONENT_COLUMNS, rowToComponentInput, type PowerComponentRow } from "@/lib/components/types";

const ROW = (overrides: Partial<PowerComponentRow> = {}): PowerComponentRow => ({
  ...Object.fromEntries(POWER_COMPONENT_COLUMNS.map((c) => [c, null])),
  id: "eltek-a", component_type: "rectifier_module", sector: "dc_power", manufacturer_id: 1,
  manufacturer_name: "Eltek", model_number: "M1", name: "N", source_citation: "c",
  review_status: "unreviewed", data_vintage: "v", created_at: 0, ...overrides,
}) as PowerComponentRow;

interface Recorded { sql: string; binds: unknown[] }

function recorderDb(
  rows: PowerComponentRow[] = [],
  firstRow: PowerComponentRow | null = null,
  changes = 1,
): { db: D1Database; prepared: Recorded[] } {
  const prepared: Recorded[] = [];
  const prepare = (sql: string): object => {
    const record: Recorded = { sql, binds: [] };
    prepared.push(record);
    const stmt = {
      bind(...args: unknown[]) { record.binds = args; return stmt; },
      async all() { return { results: rows, success: true, meta: {} }; },
      async first() { return firstRow; },
      async run() { return { success: true, meta: { changes } }; },
    };
    return stmt;
  };
  return { db: { prepare } as unknown as D1Database, prepared };
}

/** Like recorderDb, but each first() returns the next queued value (null once exhausted). */
function sequencedDb(firsts: unknown[], changes = 1): { db: D1Database; prepared: Recorded[] } {
  const queue = [...firsts];
  const prepared: Recorded[] = [];
  const prepare = (sql: string): object => {
    const record: Recorded = { sql, binds: [] };
    prepared.push(record);
    const stmt = {
      bind(...args: unknown[]) { record.binds = args; return stmt; },
      async first() { return queue.length > 0 ? queue.shift() : null; },
      async run() { return { success: true, meta: { changes } }; },
    };
    return stmt;
  };
  return { db: { prepare } as unknown as D1Database, prepared };
}

describe("rowToComponentInput", () => {
  it("should pass JOIN columns through the spread", () => {
    expect(rowToComponentInput(ROW())).toMatchObject({ manufacturer_name: "Eltek", component_type: "rectifier_module" });
  });

  it("should strip migration 0102's internal last_review_id pointer (EBATT-711)", () => {
    const out = rowToComponentInput(ROW({ last_review_id: 42 }));
    expect(out).not.toBeNull();
    expect(out).not.toHaveProperty("last_review_id");
  });

  it("should convert weight to kg and null it when weight or unit is null", () => {
    expect(rowToComponentInput(ROW({ weight: 850, weight_unit: "g" }))?.weight_kg).toBeCloseTo(0.85);
    expect(rowToComponentInput(ROW({ weight: 2, weight_unit: "lb" }))?.weight_kg).toBeCloseTo(0.90718474);
    expect(rowToComponentInput(ROW({ weight: null, weight_unit: "kg" }))?.weight_kg).toBeNull();
    expect(rowToComponentInput(ROW({ weight: 2, weight_unit: null }))?.weight_kg).toBeNull();
  });

  it.each([[0, false], [1, true], [null, null]])("should map is_full_depth %s to %s", (raw, mapped) => {
    expect(rowToComponentInput(ROW({ is_full_depth: raw }))?.is_full_depth).toBe(mapped);
  });

  it("should parse accepts_module_series JSON and keep null as null", () => {
    expect(rowToComponentInput(ROW({ accepts_module_series: '["Flatpack S"]' }))?.accepts_module_series)
      .toEqual(["Flatpack S"]);
    expect(rowToComponentInput(ROW({ accepts_module_series: null }))?.accepts_module_series).toBeNull();
  });

  it.each(['{"a":1}', "not json", "[1]"])("should return null without throwing for series %s", (text) => {
    expect(() => rowToComponentInput(ROW({ accepts_module_series: text }))).not.toThrow();
    expect(rowToComponentInput(ROW({ accepts_module_series: text }))).toBeNull();
  });

  it.each<Partial<PowerComponentRow>>([
    { component_type: "ups" }, { review_status: "approved" },
    { airflow: "top-to-bottom" }, { weight_unit: "stone", weight: 1 },
  ])("should return null for unknown vocabulary %o", (overrides) => {
    expect(rowToComponentInput(ROW(overrides))).toBeNull();
  });
});

describe("listComponents", () => {
  let warn: MockInstance;
  beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  it("should bind tenant then sector, scope to global + tenant, JOIN and order", async () => {
    const { db, prepared } = recorderDb();
    await listComponents(db, "kereru", { sector: "dc_power", reviewStatus: "all" });
    expect(prepared[0].binds).toEqual(["kereru", "dc_power"]);
    expect(prepared[0].sql).toContain("pc.tenant_id IS NULL OR pc.tenant_id = ?");
    expect(prepared[0].sql).toContain("JOIN manufacturers m ON m.id = pc.manufacturer_id");
    expect(prepared[0].sql).not.toContain("pc.review_status");
    expect(prepared[0].sql.endsWith("ORDER BY pc.component_type, pc.id")).toBe(true);
  });

  it("should append type, reviewStatus and series clauses and binds in order", async () => {
    const { db, prepared } = recorderDb();
    await listComponents(db, "t", { type: "subrack", sector: "dc_power", reviewStatus: "verified", series: "Flatpack S" });
    const { sql, binds } = prepared[0];
    expect(binds).toEqual(["t", "dc_power", "subrack", "verified", "Flatpack S"]);
    const at = ["pc.component_type = ?", "pc.review_status = ?", "pc.series = ?"].map((c) => sql.indexOf(c));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("should drop an unmappable row and log it as structured JSON", async () => {
    const { db } = recorderDb([ROW(), ROW({ id: "bad", component_type: "ups" })]);
    const result = await listComponents(db, "t", { sector: "dc_power", reviewStatus: "all" });
    expect(result.map((c) => c.id)).toEqual(["eltek-a"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toEqual({ event: "power_component_unmappable", id: "bad" });
  });

  it("should keep last_review_id out of the served read rows (EBATT-711)", async () => {
    const { db } = recorderDb([ROW({ last_review_id: 7 })]);
    const result = await listComponents(db, "t", { sector: "dc_power", reviewStatus: "all" });
    expect(result).toHaveLength(1);
    expect(result[0]).not.toHaveProperty("last_review_id");
  });
});

describe("getComponentsByIds", () => {
  const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `c${i}`);

  it("should return [] without preparing a statement for no ids", async () => {
    const { db, prepared } = recorderDb();
    expect(await getComponentsByIds(db, "t", [])).toEqual([]);
    expect(prepared).toHaveLength(0);
  });

  it("should throw RangeError above the cap and accept exactly the cap", async () => {
    await expect(getComponentsByIds(recorderDb().db, "t", ids(MAX_IDS_PER_LOOKUP + 1))).rejects.toThrow(RangeError);
    await expect(getComponentsByIds(recorderDb().db, "t", ids(90))).resolves.toEqual([]);
  });

  it("should bind tenant then ids into an IN list", async () => {
    const { db, prepared } = recorderDb();
    await getComponentsByIds(db, "t", ["a", "b"]);
    expect(prepared[0].sql).toContain("pc.id IN (?, ?)");
    expect(prepared[0].binds).toEqual(["t", "a", "b"]);
  });
});

describe("canWriteComponent (spec D5)", () => {
  it.each<[string | null, string, boolean]>([
    [null, "ebatt", true], [null, "kereru", false], ["kereru", "kereru", true], ["kereru", "ebatt", false],
  ])("should allow row tenant %s written by caller %s: %s", (rowTenant, caller, allowed) => {
    expect(canWriteComponent(rowTenant, caller)).toBe(allowed);
  });
});

describe("updateComponentAdminFields", () => {
  it("should issue the static description UPDATE and bind description then id", async () => {
    const { db, prepared } = recorderDb();
    expect(await updateComponentAdminFields(db, "row-id", { description: "d" })).toBe(true);
    expect(prepared[0].sql).toBe("UPDATE power_components SET description = ? WHERE id = ?");
    expect(prepared[0].binds).toEqual(["d", "row-id"]);
  });

  it("should bind a null description to clear it", async () => {
    const { db, prepared } = recorderDb();
    await updateComponentAdminFields(db, "row-id", { description: null });
    expect(prepared[0].sql).toBe("UPDATE power_components SET description = ? WHERE id = ?");
    expect(prepared[0].binds).toEqual([null, "row-id"]);
  });

  it("should refresh the product registry after a changed row, brand before product", async () => {
    const { db, prepared } = recorderDb();
    expect(await updateComponentAdminFields(db, "row-id", { description: "d" })).toBe(true);
    expect(prepared).toHaveLength(3);
    expect(prepared[0].sql).toContain("UPDATE power_components");
    expect(prepared[1].sql).toContain("INSERT INTO brands");
    expect(prepared[2].sql).toContain("INSERT INTO products");
    expect(prepared[1].binds).toEqual(["row-id"]);
    expect(prepared[2].binds).toEqual(["row-id"]);
  });

  it("should return false when no row changed", async () => {
    expect(await updateComponentAdminFields(recorderDb([], null, 0).db, "row-id", { description: "d" }))
      .toBe(false);
  });

  it("should issue no product statement when no row changed", async () => {
    const { db, prepared } = recorderDb([], null, 0);
    await updateComponentAdminFields(db, "row-id", { description: "d" });
    expect(prepared).toHaveLength(1);
    expect(prepared.some((p) => p.sql.includes("INSERT INTO products"))).toBe(false);
  });
});

describe("getComponentById", () => {
  it("should bind tenant then id within the visible scope and return null when no row", async () => {
    const { db, prepared } = recorderDb();
    expect(await getComponentById(db, "ebatt", "row-id")).toBeNull();
    expect(prepared[0].binds).toEqual(["ebatt", "row-id"]);
    expect(prepared[0].sql).toContain("pc.id = ?");
    expect(prepared[0].sql).toContain("pc.tenant_id IS NULL OR pc.tenant_id = ?");
  });

  it("should return the mapped row when one is visible", async () => {
    expect(await getComponentById(recorderDb([], ROW()).db, "ebatt", "eltek-a")).toMatchObject({ id: "eltek-a" });
  });

  it("should return null and log when the row is unmappable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await getComponentById(recorderDb([], ROW({ component_type: "ups" })).db, "ebatt", "eltek-a")).toBeNull();
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toEqual({ event: "power_component_unmappable", id: "eltek-a" });
    warn.mockRestore();
  });
});

describe("resolveManufacturerId", () => {
  it("should return the id of a found name with one SELECT", async () => {
    const { db, prepared } = sequencedDb([{ id: 7 }]);
    expect(await resolveManufacturerId(db, "Eltek")).toBe(7);
    expect(prepared).toHaveLength(1);
    expect(prepared[0].sql).toBe("SELECT id FROM manufacturers WHERE name = ?");
    expect(prepared[0].binds).toEqual(["Eltek"]);
  });

  it("should create an absent name as dc_system and return the re-selected id", async () => {
    const { db, prepared } = sequencedDb([null, { id: 9 }]);
    expect(await resolveManufacturerId(db, "Eltek")).toBe(9);
    expect(prepared.map((p) => p.sql)).toEqual([
      "SELECT id FROM manufacturers WHERE name = ?",
      "INSERT OR IGNORE INTO manufacturers (name, vendor_type) VALUES (?, 'dc_system')",
      "SELECT id FROM manufacturers WHERE name = ?",
    ]);
    expect(prepared[1].binds).toEqual(["Eltek"]);
  });

  it("should throw naming the manufacturer when the re-select is also empty", async () => {
    await expect(resolveManufacturerId(sequencedDb([null, null]).db, "Eltek")).rejects.toThrow(/Eltek/);
  });
});

describe("upsertComponent (EBATT-580 D2)", () => {
  const SUBRACK = (overrides: Record<string, unknown> = {}): ComponentCreate => componentCreateSchema.parse({
    id: "eltek-subrack-a", component_type: "subrack", manufacturer: "Eltek", model_number: "SR-1",
    name: "Flatpack2 sub-rack", u_height: 1, is_full_depth: true, module_slots: 3,
    accepts_module_series: ["Flatpack2"], depth_mm: 300, source_citation: "datasheet", data_vintage: "2026",
    ...overrides,
  });
  const at = (col: string): number => WRITE_COLUMNS.indexOf(col as (typeof WRITE_COLUMNS)[number]);

  it("should INSERT WRITE_COLUMNS + description with encoded binds when no row exists", async () => {
    const c = SUBRACK();
    const { db, prepared } = sequencedDb([null, { id: 7 }]);
    expect(await upsertComponent(db, c)).toBe("created");
    const insert = prepared.find((p) => p.sql.startsWith("INSERT INTO power_components"))!;
    expect(insert.sql).toContain(`INSERT INTO power_components (${[...WRITE_COLUMNS, "description"].join(", ")})`);
    expect(insert.sql).not.toContain("review_status");
    expect(insert.binds).toHaveLength(33);
    expect(insert.binds[at("is_full_depth")]).toBe(1);
    expect(insert.binds[at("accepts_module_series")]).toBe('["Flatpack2"]');
    expect(insert.binds[at("manufacturer_id")]).toBe(7);
    expect(insert.binds[32]).toBeNull();
    const sync = prepared.slice(-2);
    expect(sync[0].sql).toContain("INSERT INTO brands");
    expect(sync[1].sql).toContain("INSERT INTO products");
    expect(sync[0].binds).toEqual([c.id]);
    expect(sync[1].binds).toEqual([c.id]);
  });

  it("should UPDATE only data columns, re-checking tenant with IS, for an equal-scope row", async () => {
    const c = SUBRACK();
    const { db, prepared } = sequencedDb([{ tenant_id: null }, { id: 7 }]);
    expect(await upsertComponent(db, c)).toBe("updated");
    const { sql, binds } = prepared.find((p) => p.sql.startsWith("UPDATE power_components"))!;
    const setList = sql.slice(sql.indexOf(" SET ") + 5, sql.indexOf(" WHERE "));
    for (const col of ["id", "tenant_id", "description", "review_status", "created_at"]) {
      expect(setList.split(", ")).not.toContain(`${col} = ?`);
    }
    expect(sql.endsWith("WHERE id = ? AND tenant_id IS ?")).toBe(true);
    expect(binds).toHaveLength(32);
    expect(binds.slice(-2)).toEqual([c.id, null]);
    const sync = prepared.slice(-2);
    expect(sync[0].sql).toContain("INSERT INTO brands");
    expect(sync[1].sql).toContain("INSERT INTO products");
    expect(sync[0].binds).toEqual([c.id]);
    expect(sync[1].binds).toEqual([c.id]);
    expect(await upsertComponent(sequencedDb([{ tenant_id: null }, { id: 7 }], 0).db, c)).toBe("id_taken");
  });

  it.each<[string | null, string | null]>([[null, "kereru"], ["kereru", null]])(
    "should return id_taken with no write when the stored tenant is %s and the row's is %s",
    async (stored, incoming) => {
      const { db, prepared } = sequencedDb([{ tenant_id: stored }]);
      expect(await upsertComponent(db, SUBRACK({ tenant_id: incoming }))).toBe("id_taken");
      expect(prepared).toHaveLength(1);
    },
  );

  it("should fence the write column lists against POWER_COMPONENT_COLUMNS", () => {
    const fenced = POWER_COMPONENT_COLUMNS.filter(
      (c) => c !== "description" && c !== "review_status" && c !== "created_at",
    );
    expect(WRITE_COLUMNS).toEqual([...fenced, ...COMPONENT_RATING_COLUMNS]);
    expect(UPDATE_COLUMNS).toEqual(WRITE_COLUMNS.filter((c) => c !== "id" && c !== "tenant_id"));
    expect(WRITE_COLUMNS).not.toContain("review_status");
    expect(WRITE_COLUMNS).toHaveLength(32);
    expect(UPDATE_COLUMNS).toHaveLength(30);
  });
  it("should bind the three EBATT-625 ratings on INSERT and on an equal-scope UPDATE", async () => {
    const c = SUBRACK({ breaking_capacity_ka: 10, poles: 2, trip_characteristic: "gG" });
    const ins = sequencedDb([null, { id: 7 }]);
    await upsertComponent(ins.db, c);
    const { binds } = ins.prepared.find((p) => p.sql.startsWith("INSERT INTO power_components"))!;
    expect(COMPONENT_RATING_COLUMNS.map((k) => binds[at(k)])).toEqual([10, 2, "gG"]);
    const upd = sequencedDb([{ tenant_id: null }, { id: 7 }]);
    expect(await upsertComponent(upd.db, c)).toBe("updated");
    const u = upd.prepared.find((p) => p.sql.startsWith("UPDATE power_components"))!;
    expect(COMPONENT_RATING_COLUMNS.map((k) => u.binds[UPDATE_COLUMNS.indexOf(k)])).toEqual([10, 2, "gG"]);
  });
});
