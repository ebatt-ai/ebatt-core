/**
 * Tests for the cabinet CSV import/export library (EBATT-295 Sprint 3).
 * Pins the dormant Sprint 2 engine (importCabinets / cabinetsToCsv) and the
 * name-keyed upsertCabinetByName before Sprint 4 wires it into routes.
 *
 * The only mocked seam is the D1Database. importCabinets runs the REAL
 * parseCabinetCsv (parseCsv + Zod), so every CSV fixture is valid text with
 * lowercase headers. Inserted ids embed crypto.randomUUID() -> assert by prefix
 * only, never an exact id.
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { CabinetRow } from "../types";
import {
  importCabinets,
  cabinetsToCsv,
  CABINET_EXPORT_HEADERS,
} from "../import-export";
import { parseCabinetCsv } from "../csv-import";

// --- SQL-aware mock D1Database -------------------------------------------
// upsertCabinetByName issues 2-3 distinct prepare() calls per row and needs
// null from the name-lookup AND {max_sort} from the max-sort query within one
// call, so a single shared statement (the battery queries.test.ts pattern) is
// insufficient. This mock routes .first()/.run() by the SQL string and backs
// inserts/updates with an in-memory Map<name, {id, sort_order}>.

interface SeedRow {
  id: string;
  sort_order: number;
}

interface MockDb {
  prepare(sql: string): unknown;
  prepared: string[];
  inserts: unknown[][]; // captured bind args, one per INSERT INTO cabinets
  updates: unknown[][]; // captured bind args, one per UPDATE
  productInserts: unknown[][]; // captured bind args, one per INSERT INTO products (the registry sync)
}

function createMockDb(
  opts: {
    seed?: Record<string, SeedRow>;
    failInsertOrdinal?: number; // 1-based INSERT whose .run() should reject
  } = {},
): MockDb {
  const store = new Map<string, SeedRow>(Object.entries(opts.seed ?? {}));
  const prepared: string[] = [];
  const inserts: unknown[][] = [];
  const updates: unknown[][] = [];
  const productInserts: unknown[][] = [];
  let insertOrdinal = 0;

  function prepare(sql: string) {
    prepared.push(sql);
    let binds: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) {
        binds = args;
        return stmt;
      },
      async first(): Promise<Record<string, unknown> | null> {
        if (sql.includes("WHERE name")) {
          const hit = store.get(binds[0] as string);
          return hit ? { id: hit.id } : null;
        }
        if (sql.includes("MAX(sort_order)")) {
          const sorts = [...store.values()].map((r) => r.sort_order);
          return { max_sort: sorts.length ? Math.max(...sorts) : null };
        }
        return null;
      },
      async run(): Promise<{ success: boolean }> {
        if (sql.trimStart().startsWith("UPDATE")) {
          updates.push(binds);
          return { success: true };
        }
        // The registry sync (EBATT-687) writes products after the cabinets row; it touches no store entry,
        // so it must not count as a cabinet insert nor advance failInsertOrdinal.
        if (sql.trimStart().startsWith("INSERT INTO products")) {
          productInserts.push(binds);
          return { success: true };
        }
        // Remaining .run() path is the INSERT INTO cabinets branch.
        insertOrdinal += 1;
        if (opts.failInsertOrdinal === insertOrdinal) {
          throw new Error("D1_ERROR: simulated insert failure");
        }
        const id = binds[0] as string;
        const name = binds[1] as string;
        const sortOrder = binds[10] as number;
        store.set(name, { id, sort_order: sortOrder });
        inserts.push(binds);
        return { success: true };
      },
    };
    return stmt;
  }

  return { prepare, prepared, inserts, updates, productInserts };
}

/** Cast the loosely-typed mock to the D1Database shape importCabinets expects. */
function asDb(db: MockDb): D1Database {
  return db as unknown as D1Database;
}

/** Build a full CabinetRow for the export/round-trip cases (Tests 7-8). */
function makeCabinetRow(overrides: Partial<CabinetRow> = {}): CabinetRow {
  return {
    id: "cab-telecom-alpha-abc123",
    name: "Alpha Cab",
    category: "telecom",
    width_mm: 600,
    height_mm: 2000,
    depth_mm: 600,
    wall_thickness_mm: 3,
    door_type: "single",
    nema_rating: "3R",
    description: "Standard telecom cabinet",
    sort_order: 1,
    created_at: "2026-01-01T00:00:00Z",
    compartments: 2,
    divider_thickness_mm: 5,
    manufacturer_id: null,
    ip_rating: "IP54",
    weight_capacity_per_shelf_kg: 120,
    max_total_load_kg: 480,
    internal_width_mm: null,
    internal_depth_mm: null,
    internal_height_mm: null,
    plinth_height_mm: 100,
    top_vent_height_mm: 50,
    electronics_height_mm: 40,
    door_config: "single_front",
    mounting_type: "floor_standing",
    is_open_frame: 0,
    tier_count: null,
    tier_spacing_mm: null,
    tier_depth_positions: null,
    seismic_rating: null,
    max_load_per_tier_kg: null,
    frame_material: null,
    frame_weight_kg: null,
    review_status: "unreviewed",
    ...overrides,
  };
}

describe("parseCabinetCsv", () => {
  it("Test 1: returns the lowercased header row (Sprint 2 headers contract)", () => {
    const csv = [
      "name,category,width_mm,height_mm,depth_mm",
      "Alpha Cab,telecom,600,2000,600",
    ].join("\n");
    const parsed = parseCabinetCsv(csv);
    expect(parsed.headers).toBeDefined();
    expect(parsed.headers).toEqual([
      "name",
      "category",
      "width_mm",
      "height_mm",
      "depth_mm",
    ]);
    expect(parsed.totalRows).toBe(1);
  });
});

describe("importCabinets", () => {
  it("Test 2: a missing required header short-circuits and writes nothing", async () => {
    const csv = [
      "name,category,width_mm,height_mm", // depth_mm missing
      "Alpha Cab,telecom,600,2000",
    ].join("\n");
    const db = createMockDb();
    const result = await importCabinets(asDb(db), csv);
    expect(result.imported).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.skipped).toBe(result.totalRows);
    expect(result.errors[0].row).toBe(0);
    expect(result.errors[0].field).toBe("headers");
    expect(result.ignoredReviewStatus).toBe(0); // nothing written, nothing ignored
    expect(db.prepared).toHaveLength(0); // upsert never reached
  });

  it("Test 3: new rows insert with slug ids and incrementing sort_order", async () => {
    const csv = [
      "name,category,width_mm,height_mm,depth_mm",
      "Alpha Cab,telecom,600,2000,600",
      "Beta Cab,substation,800,2200,800",
    ].join("\n");
    const db = createMockDb();
    const result = await importCabinets(asDb(db), csv);
    expect(result.imported).toBe(2);
    expect(result.updated).toBe(0);
    expect(db.inserts).toHaveLength(2);
    // ids embed crypto.randomUUID() -> prefix match only, never an exact id
    expect(db.inserts[0][0]).toMatch(/^cab-telecom-/);
    expect(db.inserts[1][0]).toMatch(/^cab-substation-/);
    // sort_order (bind index 10) = MAX(sort_order)+1, incrementing per insert
    expect(db.inserts[0][10]).toBe(1);
    expect(db.inserts[1][10]).toBe(2);
  });

  it("Test 4: an existing name updates in place without re-inserting", async () => {
    const csv = [
      "name,category,width_mm,height_mm,depth_mm",
      "Existing Cab,telecom,610,2010,610",
    ].join("\n");
    const db = createMockDb({
      seed: { "Existing Cab": { id: "cab-telecom-existing-000001", sort_order: 7 } },
    });
    const result = await importCabinets(asDb(db), csv);
    expect(result.updated).toBe(1);
    expect(result.imported).toBe(0);
    expect(db.updates).toHaveLength(1);
    // final UPDATE bind is the existing id (WHERE id = ?)
    const updateBinds = db.updates[0];
    expect(updateBinds[updateBinds.length - 1]).toBe("cab-telecom-existing-000001");
    // update branch never touches the INSERT / MAX(sort_order) path
    expect(db.prepared.some((s) => s.includes("INSERT INTO cabinets"))).toBe(false);
    expect(db.prepared.some((s) => s.includes("MAX(sort_order)"))).toBe(false);
  });

  it("Test 5: a Zod-invalid row is collected but the batch continues", async () => {
    const csv = [
      "name,category,width_mm,height_mm,depth_mm",
      "Good One,telecom,600,2000,600",
      "Bad One,garage,600,2000,600", // invalid category
      "Good Two,outdoor,700,2100,700",
    ].join("\n");
    const db = createMockDb();
    const result = await importCabinets(asDb(db), csv);
    expect(result.totalRows).toBe(3);
    expect(result.imported + result.updated).toBe(2); // both valid rows upserted
    expect(result.skipped).toBe(1); // the invalid row
    const catErr = result.errors.find((e) => e.field === "category");
    expect(catErr).toBeDefined();
    expect(catErr?.row).toBe(2); // 1-based row number of the bad row
  });

  it("Test 6: a DB failure on one row is collected, not fatal", async () => {
    const csv = [
      "name,category,width_mm,height_mm,depth_mm",
      "Row One,telecom,600,2000,600",
      "Row Two,telecom,650,2050,650",
      "Row Three,telecom,700,2100,700",
    ].join("\n");
    const db = createMockDb({ failInsertOrdinal: 2 });
    const result = await importCabinets(asDb(db), csv);
    expect(result.imported).toBe(2); // rows 1 and 3 still inserted
    const dbErr = result.errors.find((e) => e.field === "db");
    expect(dbErr).toBeDefined();
    expect(dbErr?.row).toBe(2); // the failing row (1-based over valid rows)
  });

  it("Test 6b: ignoredReviewStatus counts written rows whose file cell was not 'unreviewed'", async () => {
    const csv = [
      "name,category,width_mm,height_mm,depth_mm,review_status",
      "Alpha Cab,telecom,600,2000,600,verified",
      "Beta Cab,substation,800,2200,800,unreviewed",
    ].join("\n");
    const db = createMockDb();
    const result = await importCabinets(asDb(db), csv);
    expect(result.imported).toBe(2);
    expect(result.ignoredReviewStatus).toBe(1); // only Alpha's cell was ignored
    expect(db.prepared.filter((s) => s.includes("INSERT INTO cabinets") || s.includes("UPDATE cabinets"))
      .some((s) => s.includes("review_status"))).toBe(false); // never written, only read/exported
  });

  it("Test 6c: a row that fails its upsert is not counted as an ignored status", async () => {
    const csv = [
      "name,category,width_mm,height_mm,depth_mm,review_status",
      "Row One,telecom,600,2000,600,unreviewed",
      "Row Two,telecom,650,2050,650,verified", // the failing insert
      "Row Three,telecom,700,2100,700,unreviewed",
    ].join("\n");
    const db = createMockDb({ failInsertOrdinal: 2 });
    const result = await importCabinets(asDb(db), csv);
    expect(result.imported).toBe(2);
    expect(result.ignoredReviewStatus).toBe(0); // the 'verified' row was never written
  });
});

describe("cabinetsToCsv", () => {
  it("Test 7: RFC-4180-escapes fields and serializes null as empty", () => {
    const row = makeCabinetRow({
      description: 'Rack, "premium"',
      nema_rating: null,
      ip_rating: null,
    });
    const lines = cabinetsToCsv([row]).split("\n");
    expect(lines[0]).toBe(CABINET_EXPORT_HEADERS.join(","));
    // comma + double-quote field is quote-wrapped with doubled quotes
    expect(lines[1]).toContain('"Rack, ""premium"""');
    // null nema/ip serialize as empty fields, never the literal "null"
    expect(lines[1]).not.toContain("null");
  });

  it("Test 8: export -> import round-trips stable fields and strips id", () => {
    const row = makeCabinetRow();
    const parsed = parseCabinetCsv(cabinetsToCsv([row]));
    expect(parsed.valid).toHaveLength(1);
    expect(parsed.errors).toHaveLength(0);
    const back = parsed.valid[0];
    // non-strict schema strips the exported id column
    expect("id" in back).toBe(false);
    // stable fields survive the round trip (numbers coerced back from strings)
    expect(back.name).toBe(row.name);
    expect(back.category).toBe(row.category);
    expect(back.width_mm).toBe(row.width_mm);
    expect(back.height_mm).toBe(row.height_mm);
    expect(back.depth_mm).toBe(row.depth_mm);
    expect(back.door_type).toBe(row.door_type);
    expect(back.door_config).toBe(row.door_config);
    expect(back.mounting_type).toBe(row.mounting_type);
    // fixture uses non-null nema + integer weight, so those survive too
    expect(back.nema_rating).toBe(row.nema_rating);
    expect(back.weight_capacity_per_shelf_kg).toBe(row.weight_capacity_per_shelf_kg);
  });
});
