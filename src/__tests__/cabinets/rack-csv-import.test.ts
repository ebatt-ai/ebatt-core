/**
 * EBATT-297 Sprint 4: rack fields + review_status through the CSV pipeline.
 * Pins the cabinetCsvRowSchema cross-field gate (spec §4.4/§5 Sprint 4), the
 * 9-column export round-trip, and the upsertCabinetByName bind positions.
 *
 * The only mocked seam is the D1Database — the SQL-routing mock replicates the
 * import-export.test.ts pattern (copied, not imported across test files).
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { CabinetRow } from "@/lib/cabinets/types";
import { parseCabinetCsv } from "@/lib/cabinets/csv-import";
import { cabinetsToCsv, importCabinets } from "@/lib/cabinets/import-export";
import { upsertCabinetByName } from "@/lib/cabinets/queries";

// --- SQL-aware mock D1Database (import-export.test.ts L21-70 pattern) -----

interface SeedRow {
  id: string;
  sort_order: number;
}

interface MockDb {
  prepare(sql: string): unknown;
  prepared: string[];
  inserts: unknown[][]; // captured bind args, one per INSERT
  updates: unknown[][]; // captured bind args, one per UPDATE
  productInserts: unknown[][]; // captured bind args, one per INSERT INTO products (the registry sync)
}

function createMockDb(opts: { seed?: Record<string, SeedRow> } = {}): MockDb {
  const store = new Map<string, SeedRow>(Object.entries(opts.seed ?? {}));
  const prepared: string[] = [];
  const inserts: unknown[][] = [];
  const updates: unknown[][] = [];
  const productInserts: unknown[][] = [];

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
        // The registry sync (EBATT-687) writes products after the cabinets row; it touches no store entry.
        if (sql.trimStart().startsWith("INSERT INTO products")) {
          productInserts.push(binds);
          return { success: true };
        }
        // Remaining .run() path is the INSERT INTO cabinets branch.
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

function asDb(db: MockDb): D1Database {
  return db as unknown as D1Database;
}

// --- Fixtures ---------------------------------------------------------------

const RACK_HEADERS =
  "name,category,width_mm,height_mm,depth_mm,is_open_frame,tier_count," +
  "tier_spacing_mm,tier_depth_positions,seismic_rating,max_load_per_tier_kg," +
  "frame_material,frame_weight_kg";

const VALID_RACK_ROW =
  'Rack Alpha,substation,600,2100,400,1,2,450,"[1,1]",IEEE 693 Moderate,320,steel,85';

/** Full rack CabinetRow for the export round-trip case (Test 6). */
function makeRackRow(overrides: Partial<CabinetRow> = {}): CabinetRow {
  return {
    id: "cab-substation-rack-abc123",
    name: "Rack Row",
    category: "substation",
    width_mm: 610,
    height_mm: 2100,
    depth_mm: 400,
    wall_thickness_mm: 0,
    door_type: "front_access",
    nema_rating: null,
    description: "2-tier open rack",
    sort_order: 43,
    created_at: "2026-07-01T00:00:00Z",
    compartments: 1,
    divider_thickness_mm: 0,
    manufacturer_id: null,
    ip_rating: null,
    weight_capacity_per_shelf_kg: null,
    max_total_load_kg: null,
    internal_width_mm: null,
    internal_depth_mm: null,
    internal_height_mm: null,
    plinth_height_mm: 0,
    top_vent_height_mm: 0,
    electronics_height_mm: 0,
    door_config: "front_access",
    mounting_type: "floor_standing",
    is_open_frame: 1,
    tier_count: 2,
    tier_spacing_mm: 450,
    tier_depth_positions: "[1,1]",
    seismic_rating: "IEEE 693 Moderate",
    max_load_per_tier_kg: 320,
    frame_material: "steel",
    frame_weight_kg: 85,
    review_status: "unreviewed",
    ...overrides,
  };
}

// --- Tests -------------------------------------------------------------------

describe("cabinetCsvRowSchema rack gate (via parseCabinetCsv)", () => {
  it("Test 1: a valid rack row parses with all 9 fields; review_status defaults to unreviewed when the column is absent", () => {
    const parsed = parseCabinetCsv([RACK_HEADERS, VALID_RACK_ROW].join("\n"));
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.valid).toHaveLength(1);
    const row = parsed.valid[0];
    expect(row.is_open_frame).toBe(1);
    expect(row.tier_count).toBe(2);
    expect(row.tier_spacing_mm).toBe(450);
    expect(row.tier_depth_positions).toBe("[1,1]");
    expect(row.seismic_rating).toBe("IEEE 693 Moderate");
    expect(row.max_load_per_tier_kg).toBe(320);
    expect(row.frame_material).toBe("steel");
    expect(row.frame_weight_kg).toBe(85);
    expect(row.review_status).toBe("unreviewed");
  });

  it("Test 2: is_open_frame=1 missing tier_count fails with a per-row error naming tier_count", () => {
    const row =
      'Rack Beta,substation,600,2100,400,1,,450,"[1,1]",,320,steel,85';
    const parsed = parseCabinetCsv([RACK_HEADERS, row].join("\n"));
    expect(parsed.valid).toHaveLength(0);
    const err = parsed.errors.find((e) => e.field === "tier_count");
    expect(err).toBeDefined();
    expect(err?.message).toBe("tier_count is required when is_open_frame=1");
  });

  it("Test 3: tier_depth_positions length disagreeing with tier_count fails on tier_depth_positions", () => {
    const row =
      'Rack Gamma,substation,600,2100,400,1,2,450,"[1,1,1]",zone,320,steel,85';
    const parsed = parseCabinetCsv([RACK_HEADERS, row].join("\n"));
    expect(parsed.valid).toHaveLength(0);
    const err = parsed.errors.find((e) => e.field === "tier_depth_positions");
    expect(err).toBeDefined();
    expect(err?.message).toContain("length === tier_count");
  });

  it("Test 4: tier fields on an enclosed row (is_open_frame=0 or absent) are rejected", () => {
    const explicitZero = "Enclosed One,telecom,600,2000,600,0,2,,,,,,";
    const absent = "Enclosed Two,telecom,600,2000,600,,2,,,,,,";
    for (const dataRow of [explicitZero, absent]) {
      const parsed = parseCabinetCsv([RACK_HEADERS, dataRow].join("\n"));
      expect(parsed.valid).toHaveLength(0);
      const err = parsed.errors.find((e) => e.field === "tier_count");
      expect(err).toBeDefined();
      expect(err?.message).toBe("tier_count is only valid when is_open_frame=1");
    }
  });

  it("Test 5: review_status enum rejects unknown values and accepts verified", () => {
    const headers = `${RACK_HEADERS},review_status`;
    // 8 empty rack fields (is_open_frame .. frame_weight_kg) before review_status
    const enclosedRow = (name: string, reviewStatus: string): string =>
      [name, "telecom", "600", "2000", "600", ...Array(8).fill(""), reviewStatus].join(",");

    const rejected = parseCabinetCsv(
      [headers, enclosedRow("Enclosed Three", "approved")].join("\n"),
    );
    expect(rejected.valid).toHaveLength(0);
    expect(rejected.errors.some((e) => e.field === "review_status")).toBe(true);

    const accepted = parseCabinetCsv(
      [headers, enclosedRow("Enclosed Four", "verified")].join("\n"),
    );
    expect(accepted.errors).toHaveLength(0);
    expect(accepted.valid).toHaveLength(1);
    expect(accepted.valid[0].review_status).toBe("verified");
  });

  it("Test 6: export -> import round-trips all 9 rack field values, including the comma-bearing JSON array", () => {
    const row = makeRackRow();
    const parsed = parseCabinetCsv(cabinetsToCsv([row]));
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.valid).toHaveLength(1);
    const back = parsed.valid[0];
    // non-strict schema strips the exported id column
    expect("id" in back).toBe(false);
    expect(back.is_open_frame).toBe(1);
    expect(back.tier_count).toBe(2);
    expect(back.tier_spacing_mm).toBe(450);
    expect(back.tier_depth_positions).toBe("[1,1]");
    expect(back.seismic_rating).toBe("IEEE 693 Moderate");
    expect(back.max_load_per_tier_kg).toBe(320);
    expect(back.frame_material).toBe("steel");
    expect(back.frame_weight_kg).toBe(85);
    expect(back.review_status).toBe("unreviewed");
  });
});

describe("upsertCabinetByName rack binds", () => {
  it("Test 7: UPDATE carries the 8 rack values at binds 18-25 with id last; INSERT at binds 21-28 with sort_order at 10", async () => {
    const row = parseCabinetCsv([RACK_HEADERS, VALID_RACK_ROW].join("\n")).valid[0];

    const hit = createMockDb({
      seed: { "Rack Alpha": { id: "cab-substation-rack-000001", sort_order: 7 } },
    });
    await upsertCabinetByName(asDb(hit), row);
    expect(hit.updates).toHaveLength(1);
    const u = hit.updates[0];
    expect(u).toHaveLength(27); // 26 SET columns + the WHERE id (EBATT-704: review_status removed)
    expect(u.slice(18, 26)).toEqual([
      1, 2, 450, "[1,1]", "IEEE 693 Moderate", 320, "steel", 85,
    ]);
    expect(u[26]).toBe("cab-substation-rack-000001"); // WHERE id stays last
    // EBATT-704: the import writes no review_status column at all
    expect(hit.prepared.some(
      (sql) => sql.includes("UPDATE cabinets") && sql.includes("review_status"))).toBe(false);
    expect(hit.inserts).toHaveLength(0); // a hit updates, it never inserts a cabinet
    expect(hit.productInserts).toHaveLength(1);
    expect(hit.productInserts[0][0]).toBe("cab-substation-rack-000001");

    const miss = createMockDb();
    await upsertCabinetByName(asDb(miss), row);
    expect(miss.inserts).toHaveLength(1);
    const i = miss.inserts[0];
    expect(i).toHaveLength(29); // EBATT-704: 29 columns, 29 binds
    expect(i[10]).toBe(1); // sort_order position unchanged (existing Test 3 contract)
    expect(i.slice(21, 29)).toEqual([
      1, 2, 450, "[1,1]", "IEEE 693 Moderate", 320, "steel", 85,
    ]);
    expect(miss.prepared.some(
      (sql) => sql.includes("INSERT INTO cabinets") && sql.includes("review_status"))).toBe(false);
    // the id carries generateCabinetSlug's random suffix: assert the linkage, never a literal
    expect(miss.productInserts).toHaveLength(1);
    expect(miss.productInserts[0][0]).toBe(miss.inserts[0][0]);
  });
});

describe("backwards compatibility", () => {
  it("Test 8: an EBATT-295-era 20-header CSV without rack columns imports cleanly with defaults", async () => {
    const csv = [
      "id,name,category,width_mm,height_mm,depth_mm,wall_thickness_mm,door_type," +
        "nema_rating,description,compartments,divider_thickness_mm,ip_rating," +
        "weight_capacity_per_shelf_kg,max_total_load_kg,mounting_type," +
        "plinth_height_mm,top_vent_height_mm,electronics_height_mm,door_config",
      "cab-telecom-legacy-1,Legacy Cab,telecom,600,2000,600,3,single,3R,Standard," +
        "2,5,IP54,120,480,floor_standing,100,50,40,single_front",
    ].join("\n");
    const db = createMockDb();
    const result = await importCabinets(asDb(db), csv);
    expect(result.errors).toHaveLength(0);
    expect(result.imported).toBe(1);
    expect(result.ignoredReviewStatus).toBe(0); // no review_status cell in a 20-header file
    expect(db.inserts).toHaveLength(1);
    expect(db.productInserts).toHaveLength(1);
    // schema defaults flow through to the new bind positions
    expect(db.inserts[0][21]).toBe(0); // is_open_frame
    // EBATT-704: review_status is never bound, so the row takes the 0061 DDL default
    expect(db.inserts[0]).toHaveLength(29);
    expect(db.inserts[0]).not.toContain("unreviewed");
  });
});
