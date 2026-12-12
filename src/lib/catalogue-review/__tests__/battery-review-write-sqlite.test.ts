/**
 * EBATT-715 Sprint 3 (spec §5 Sprint 3 tests 1–6): `applyCatalogueReview` on real SQLite through
 * ../review-sqlite-harness (migrations 0102 and 0103 applied), for a battery whose discharge table is
 * attested as a set.
 *
 * The fixture battery is inserted here, not by the harness SEED (DC6): manufacturer 1 'Eltek' is
 * seeded, the battery and its three discharge rows are not. Values use at most 4 decimal places (A3).
 * Error text is asserted by substring and row state by SELECT — never by `meta.changes` (EBATT-676).
 * Test 4 pins the components and cabinets SQL text and binds to literals copied from the pre-change
 * file (`git show f423a854e:src/lib/catalogue-review/review-write.ts`), so widening the vocabulary
 * cannot change their statements (R-S3-6).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { canonicalAttestedJson, sha256Hex } from "../attested";
import { attestedColumnNames } from "../descriptors";
import { BATTERIES_DESCRIPTOR, DISCHARGE_RATES_SET } from "../descriptors/batteries";
import { getReviewHistory } from "../history";
import {
  applyCatalogueReview,
  canonicalSetJson,
  setEqualSql,
  type CatalogueReviewInput,
  type CatalogueReviewOutcome,
} from "../review-write";
import type { AttestedSetTuple, AttestedValue } from "../types";
import { createReviewDb, ids, rowsOf } from "./review-sqlite-harness";

type Row = Record<string, unknown>;
type Table = "power_components" | "cabinets";

const BATTERY = 7150101;
const BATTERY_ID = String(BATTERY);
const BATTERY_PRODUCT = `prd_bat_${BATTERY}`;
const EVIDENCE = {
  documentId: null,
  title: "EB715 fixture datasheet",
  documentDate: "2026-10-01",
  sourceUrl: "https://example.test/eb715.pdf",
  sha256: null,
};

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createReviewDb());
  insertBattery();
});

afterEach(() => {
  db.close();
});

function run(sql: string, ...args: unknown[]): void {
  const statement = db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

function count(sql: string, ...args: unknown[]): number {
  return Number(rowsOf(db, sql, ...args)[0].n);
}

/** The fixture: every attested column stored, the three basis columns NULL (0103 defaults). */
function insertBattery(id: number = BATTERY): void {
  run(
    `INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
       cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years)
     VALUES (?, 1, ?, 'BR range', 'VRLA', 12, 6, 150, 50, 400, 200, 250, 10)`,
    id,
    `BR-${id}`,
  );
  run("INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)", id, 1.75, 60, 30.5);
  run("INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)", id, 1.8, 60, 27);
  run("INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)", id, 1.75, 180, 10);
}

/** The values a caller was shown: the battery's own attested columns, as SQLite returns them. */
function attestedOfBattery(id: string = BATTERY_ID): Record<string, AttestedValue> {
  const row = rowsOf(db, "SELECT * FROM batteries WHERE id = ?", id)[0];
  return Object.fromEntries(
    attestedColumnNames("batteries").map((column) => [column, (row[column] ?? null) as AttestedValue]),
  );
}

function attestedOf(table: Table, id: string): Record<string, AttestedValue> {
  const row = rowsOf(db, `SELECT * FROM ${table} WHERE id = ?`, id)[0];
  return Object.fromEntries(
    attestedColumnNames(table).map((column) => [column, (row[column] ?? null) as AttestedValue]),
  );
}

/** The stored discharge table as tuples, in the descriptor's column order, sorted by key columns. */
function storedTuples(id: string = BATTERY_ID): AttestedSetTuple[] {
  return rowsOf(
    db,
    "SELECT end_voltage_vpc, duration_minutes, amps FROM discharge_rates WHERE battery_id = ? " +
      "ORDER BY end_voltage_vpc, duration_minutes",
    id,
  ).map((row) => [Number(row.end_voltage_vpc), Number(row.duration_minutes), Number(row.amps)]);
}

function input(overrides: Partial<CatalogueReviewInput> = {}): CatalogueReviewInput {
  return {
    table: "batteries",
    status: "verified",
    rows: [{ id: BATTERY_ID, attested: attestedOfBattery(), sets: { discharge_rates: storedTuples() } }],
    evidence: EVIDENCE,
    note: "EBATT-715 test",
    reviewer: { userId: ids.op, email: "op@example.test" },
    ...overrides,
  };
}

function reviewed(outcome: CatalogueReviewOutcome): { id: string; reviewId: number }[] {
  expect(outcome.kind).toBe("reviewed");
  if (outcome.kind !== "reviewed") throw new Error(`expected reviewed, got ${outcome.kind}`);
  return outcome.reviewed;
}

function batteryRow(): Row {
  return rowsOf(db, "SELECT * FROM batteries WHERE id = ?", BATTERY_ID)[0];
}

function productOf(id: string): Row | undefined {
  return rowsOf(db, "SELECT * FROM products WHERE id = ?", id)[0];
}

function record(reviewId: number): Row {
  return rowsOf(db, "SELECT * FROM catalogue_reviews WHERE id = ?", reviewId)[0];
}

function reviewCount(): number {
  return count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries'");
}

/** The harness adapter with each prepared statement's SQL and bound values captured. */
function captureStatements(inner: D1Database): {
  d1: D1Database;
  calls: { sql: string; args: unknown[] }[];
} {
  const calls: { sql: string; args: unknown[] }[] = [];
  const prepare = (sql: string): D1PreparedStatement => {
    const statement = inner.prepare(sql);
    const call: { sql: string; args: unknown[] } = { sql, args: [] };
    calls.push(call);
    return {
      ...statement,
      bind: (...values: unknown[]) => {
        call.args = values;
        return statement.bind(...values);
      },
    } as D1PreparedStatement;
  };
  return { d1: { ...inner, prepare } as D1Database, calls };
}

/** The component statements captured from the pre-change file's code path, as literals. */
const COMPONENT_CALLS: { sql: string; args: unknown[] }[] = [
  {
    sql:
      "UPDATE power_components SET review_status = CASE WHEN EXISTS (SELECT 1 FROM power_components t WHERE t.id = ?1 AND t.manufacturer_id IS ?2 AND t.model_number IS ?3 AND t.component_type IS ?4 AND t.series IS ?5 AND t.u_height IS ?6 AND t.is_full_depth IS ?7 AND t.airflow IS ?8 AND t.slot_width_units IS ?9 AND t.height_mm IS ?10 AND t.width_mm IS ?11 AND t.depth_mm IS ?12 AND t.weight IS ?13 AND t.weight_unit IS ?14 AND t.heat_load_w IS ?15 AND t.voltage_dc IS ?16 AND t.current_a IS ?17 AND t.power_w IS ?18 AND t.input_phase IS ?19 AND t.efficiency_pct IS ?20 AND t.module_slots IS ?21 AND t.accepts_module_series IS ?22 AND t.controller_provision IS ?23 AND t.breaking_capacity_ka IS ?24 AND t.poles IS ?25 AND t.trip_characteristic IS ?26) THEN review_status END WHERE id = (SELECT MIN(id) FROM power_components)",
    args: ["pc-a", 1, "PC-A", "subrack", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
  },
  {
    sql:
      "INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, attested_json, attested_sha256, evidence_title, evidence_document_date, evidence_source_url, evidence_sha256, evidence_document_id, reviewer_user_id, reviewer_email, note) SELECT 'power_components', CAST(t.id AS TEXT), 'review', t.review_status, ?2, ?3, ?4, COALESCE(d.title, ?5), COALESCE(d.issued_date, ?6), COALESCE(d.source_url, ?7), COALESCE(d.sha256, ?8), ?9, ?10, ?11, ?12 FROM power_components t LEFT JOIN product_documents d ON d.id = ?9 WHERE t.id = ?1 AND t.manufacturer_id IS ?13 AND t.model_number IS ?14 AND t.component_type IS ?15 AND t.series IS ?16 AND t.u_height IS ?17 AND t.is_full_depth IS ?18 AND t.airflow IS ?19 AND t.slot_width_units IS ?20 AND t.height_mm IS ?21 AND t.width_mm IS ?22 AND t.depth_mm IS ?23 AND t.weight IS ?24 AND t.weight_unit IS ?25 AND t.heat_load_w IS ?26 AND t.voltage_dc IS ?27 AND t.current_a IS ?28 AND t.power_w IS ?29 AND t.input_phase IS ?30 AND t.efficiency_pct IS ?31 AND t.module_slots IS ?32 AND t.accepts_module_series IS ?33 AND t.controller_provision IS ?34 AND t.breaking_capacity_ka IS ?35 AND t.poles IS ?36 AND t.trip_characteristic IS ?37 RETURNING id",
    args: ["pc-a", "verified", "{\"manufacturer_id\":1,\"model_number\":\"PC-A\",\"component_type\":\"subrack\",\"series\":null,\"u_height\":null,\"is_full_depth\":null,\"airflow\":null,\"slot_width_units\":null,\"height_mm\":null,\"width_mm\":null,\"depth_mm\":null,\"weight\":null,\"weight_unit\":null,\"heat_load_w\":null,\"voltage_dc\":null,\"current_a\":null,\"power_w\":null,\"input_phase\":null,\"efficiency_pct\":null,\"module_slots\":null,\"accepts_module_series\":null,\"controller_provision\":null,\"breaking_capacity_ka\":null,\"poles\":null,\"trip_characteristic\":null}", "8005b2f93ce463b4e5e24eed96e984f039ac20eba276456f41c5e81261767fe1", "EB715 fixture datasheet", "2026-10-01", "https://example.test/eb715.pdf", null, null, "u-op", "op@example.test", "unchanged", 1, "PC-A", "subrack", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
  },
  {
    sql:
      "UPDATE power_components SET review_status = ?2, last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r WHERE r.spec_table = 'power_components' AND r.spec_id = CAST(?1 AS TEXT)) WHERE id = ?1",
    args: ["pc-a", "verified"],
  },
  {
    sql:
      "INSERT INTO brands (id, name, manufacturer_id) SELECT 'brd_' || m.id, m.name, m.id FROM manufacturers m WHERE m.id = (SELECT manufacturer_id FROM power_components WHERE id = ?) ON CONFLICT DO NOTHING;",
    args: ["pc-a"],
  },
  {
    sql:
      "INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation) SELECT 'prd_pc_' || pc.id, 'brd_' || pc.manufacturer_id, pc.model_number, lower(replace(replace(replace(replace(replace(trim(pc.model_number), ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')), pc.component_type, pc.name, 'power_components', pc.id, CASE WHEN pc.tenant_id IS NULL THEN 'public' ELSE 'org_private' END, CASE WHEN pc.tenant_id IS NULL THEN NULL ELSE t.owner_org_id END, 'T1', pc.review_status, pc.data_vintage, pc.source_citation FROM power_components pc LEFT JOIN tenants t ON t.id = pc.tenant_id WHERE pc.id = ? ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');",
    args: ["pc-a"],
  },
];

/** The cabinet statements captured from the pre-change file's code path, as literals. */
const CABINET_CALLS: { sql: string; args: unknown[] }[] = [
  {
    sql:
      "UPDATE cabinets SET review_status = CASE WHEN EXISTS (SELECT 1 FROM cabinets t WHERE t.id = ?1 AND t.manufacturer_id IS ?2 AND t.category IS ?3 AND t.width_mm IS ?4 AND t.height_mm IS ?5 AND t.depth_mm IS ?6 AND t.wall_thickness_mm IS ?7 AND t.door_type IS ?8 AND t.nema_rating IS ?9 AND t.ip_rating IS ?10 AND t.compartments IS ?11 AND t.divider_thickness_mm IS ?12 AND t.weight_capacity_per_shelf_kg IS ?13 AND t.max_total_load_kg IS ?14 AND t.internal_width_mm IS ?15 AND t.internal_depth_mm IS ?16 AND t.internal_height_mm IS ?17 AND t.plinth_height_mm IS ?18 AND t.top_vent_height_mm IS ?19 AND t.electronics_height_mm IS ?20 AND t.door_config IS ?21 AND t.mounting_type IS ?22 AND t.is_open_frame IS ?23 AND t.tier_count IS ?24 AND t.tier_spacing_mm IS ?25 AND t.tier_depth_positions IS ?26 AND t.seismic_rating IS ?27 AND t.max_load_per_tier_kg IS ?28 AND t.frame_material IS ?29 AND t.frame_weight_kg IS ?30) THEN review_status END WHERE id = (SELECT MIN(id) FROM cabinets)",
    args: ["cab-a", null, "telecom", 600, 600, 400, 3, "single", null, null, 1, 0, null, null, null, null, null, 0, 0, 0, "single_front", "floor_standing", 0, null, null, null, null, null, null, null],
  },
  {
    sql:
      "INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, attested_json, attested_sha256, evidence_title, evidence_document_date, evidence_source_url, evidence_sha256, evidence_document_id, reviewer_user_id, reviewer_email, note) SELECT 'cabinets', CAST(t.id AS TEXT), 'review', t.review_status, ?2, ?3, ?4, COALESCE(d.title, ?5), COALESCE(d.issued_date, ?6), COALESCE(d.source_url, ?7), COALESCE(d.sha256, ?8), ?9, ?10, ?11, ?12 FROM cabinets t LEFT JOIN product_documents d ON d.id = ?9 WHERE t.id = ?1 AND t.manufacturer_id IS ?13 AND t.category IS ?14 AND t.width_mm IS ?15 AND t.height_mm IS ?16 AND t.depth_mm IS ?17 AND t.wall_thickness_mm IS ?18 AND t.door_type IS ?19 AND t.nema_rating IS ?20 AND t.ip_rating IS ?21 AND t.compartments IS ?22 AND t.divider_thickness_mm IS ?23 AND t.weight_capacity_per_shelf_kg IS ?24 AND t.max_total_load_kg IS ?25 AND t.internal_width_mm IS ?26 AND t.internal_depth_mm IS ?27 AND t.internal_height_mm IS ?28 AND t.plinth_height_mm IS ?29 AND t.top_vent_height_mm IS ?30 AND t.electronics_height_mm IS ?31 AND t.door_config IS ?32 AND t.mounting_type IS ?33 AND t.is_open_frame IS ?34 AND t.tier_count IS ?35 AND t.tier_spacing_mm IS ?36 AND t.tier_depth_positions IS ?37 AND t.seismic_rating IS ?38 AND t.max_load_per_tier_kg IS ?39 AND t.frame_material IS ?40 AND t.frame_weight_kg IS ?41 RETURNING id",
    args: ["cab-a", "verified", "{\"manufacturer_id\":null,\"category\":\"telecom\",\"width_mm\":600,\"height_mm\":600,\"depth_mm\":400,\"wall_thickness_mm\":3,\"door_type\":\"single\",\"nema_rating\":null,\"ip_rating\":null,\"compartments\":1,\"divider_thickness_mm\":0,\"weight_capacity_per_shelf_kg\":null,\"max_total_load_kg\":null,\"internal_width_mm\":null,\"internal_depth_mm\":null,\"internal_height_mm\":null,\"plinth_height_mm\":0,\"top_vent_height_mm\":0,\"electronics_height_mm\":0,\"door_config\":\"single_front\",\"mounting_type\":\"floor_standing\",\"is_open_frame\":0,\"tier_count\":null,\"tier_spacing_mm\":null,\"tier_depth_positions\":null,\"seismic_rating\":null,\"max_load_per_tier_kg\":null,\"frame_material\":null,\"frame_weight_kg\":null}", "aa18fa1aa71e8c879526e6149c00f9b61073a1a0417007ce0284489bdf2132c6", "EB715 fixture datasheet", "2026-10-01", "https://example.test/eb715.pdf", null, null, "u-op", "op@example.test", "unchanged", null, "telecom", 600, 600, 400, 3, "single", null, null, 1, 0, null, null, null, null, null, 0, 0, 0, "single_front", "floor_standing", 0, null, null, null, null, null, null, null],
  },
  {
    sql:
      "UPDATE cabinets SET review_status = ?2, last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r WHERE r.spec_table = 'cabinets' AND r.spec_id = CAST(?1 AS TEXT)) WHERE id = ?1",
    args: ["cab-a", "verified"],
  },
  {
    sql:
      "INSERT INTO products (id, brand_id, model_number, model_number_norm, category, name, spec_table, spec_id, visibility, owner_org_id, trust_tier, review_status, data_vintage, source_citation) SELECT 'prd_cab_' || c.id, NULL, NULL, NULL, 'cabinet', c.name, 'cabinets', c.id, 'public', NULL, 'T1', c.review_status, NULL, NULL FROM cabinets c WHERE c.id = ? ON CONFLICT (spec_table, spec_id) DO UPDATE SET brand_id = excluded.brand_id, model_number = excluded.model_number, model_number_norm = excluded.model_number_norm, category = excluded.category, name = excluded.name, visibility = excluded.visibility, owner_org_id = excluded.owner_org_id, review_status = excluded.review_status, data_vintage = excluded.data_vintage, source_citation = excluded.source_citation, updated_at = datetime('now');",
    args: ["cab-a"],
  },
];

describe("applyCatalogueReview for a battery (real SQLite, 0102 and 0103 applied)", () => {
  it("case 1: verifies the battery, its product and the canonical discharge set", async () => {
    const outcome = reviewed(
      await applyCatalogueReview(d1, input({
        // The tuples the reviewer was shown may arrive in any order.
        rows: [{ id: BATTERY_ID, attested: attestedOfBattery(), sets: { discharge_rates: [...storedTuples()].reverse() } }],
      })),
    );

    expect(outcome).toHaveLength(1);
    const reviewId = outcome[0].reviewId;
    const battery = batteryRow();
    expect(battery.review_status).toBe("verified");
    expect(Number(battery.last_review_id)).toBe(reviewId);
    expect(productOf(BATTERY_PRODUCT)?.review_status).toBe("verified");

    const stored = record(reviewId);
    const canonical = JSON.parse(
      canonicalAttestedJson("batteries", attestedOfBattery()),
    ) as Record<string, AttestedValue>;
    expect(JSON.parse(String(stored.attested_json))).toEqual({
      ...canonical,
      discharge_rates: canonicalSetJson(DISCHARGE_RATES_SET, storedTuples()),
    });
    expect(stored.attested_sha256).toBe(await sha256Hex(String(stored.attested_json)));
  });

  it("case 2a: one amps value differing from the stored table is stale and writes nothing", async () => {
    const recordsBefore = reviewCount();
    const tuples = storedTuples();
    tuples[2] = [tuples[2][0], tuples[2][1], 10.5];

    const outcome = await applyCatalogueReview(d1, input({
      rows: [{ id: BATTERY_ID, attested: attestedOfBattery(), sets: { discharge_rates: tuples } }],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(batteryRow().review_status).toBe("unreviewed");
    expect(batteryRow().last_review_id).toBeNull();
    expect(productOf(BATTERY_PRODUCT)).toBeUndefined();
  });

  it("case 2b: a missing tuple is stale and writes nothing", async () => {
    const recordsBefore = reviewCount();
    const outcome = await applyCatalogueReview(d1, input({
      rows: [{ id: BATTERY_ID, attested: attestedOfBattery(), sets: { discharge_rates: storedTuples().slice(0, 2) } }],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(batteryRow().review_status).toBe("unreviewed");
    expect(productOf(BATTERY_PRODUCT)).toBeUndefined();
  });

  it("case 2c: an extra tuple is stale and writes nothing", async () => {
    const recordsBefore = reviewCount();
    const outcome = await applyCatalogueReview(d1, input({
      rows: [
        {
          id: BATTERY_ID,
          attested: attestedOfBattery(),
          sets: { discharge_rates: [...storedTuples(), [1.9, 30, 45.25]] },
        },
      ],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(batteryRow().review_status).toBe("unreviewed");
    expect(productOf(BATTERY_PRODUCT)).toBeUndefined();
  });

  it("case 2d: an empty set against a non-empty table is stale and writes nothing", async () => {
    const recordsBefore = reviewCount();
    const outcome = await applyCatalogueReview(d1, input({
      rows: [{ id: BATTERY_ID, attested: attestedOfBattery(), sets: { discharge_rates: [] } }],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(batteryRow().review_status).toBe("unreviewed");
    expect(productOf(BATTERY_PRODUCT)).toBeUndefined();
  });

  it("case 3: a stale column value is stale exactly as for components", async () => {
    const recordsBefore = reviewCount();
    const outcome = await applyCatalogueReview(d1, input({
      rows: [
        {
          id: BATTERY_ID,
          attested: { ...attestedOfBattery(), nominal_capacity_ah: 999 },
          sets: { discharge_rates: storedTuples() },
        },
      ],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(reviewCount()).toBe(recordsBefore);
    expect(batteryRow().review_status).toBe("unreviewed");
    expect(productOf(BATTERY_PRODUCT)).toBeUndefined();
  });

  it("case 4: a components and a cabinets review issue the same SQL text and binds as before", async () => {
    const component = captureStatements(d1);
    reviewed(await applyCatalogueReview(component.d1, {
      table: "power_components",
      status: "verified",
      rows: [{ id: ids.pcA, attested: attestedOf("power_components", ids.pcA) }],
      evidence: EVIDENCE,
      note: "unchanged",
      reviewer: { userId: ids.op, email: "op@example.test" },
    }));

    const cabinet = captureStatements(d1);
    reviewed(await applyCatalogueReview(cabinet.d1, {
      table: "cabinets",
      status: "verified",
      rows: [{ id: ids.cabA, attested: attestedOf("cabinets", ids.cabA) }],
      evidence: EVIDENCE,
      note: "unchanged",
      reviewer: { userId: ids.op, email: "op@example.test" },
    }));

    expect(component.calls).toEqual(COMPONENT_CALLS);
    expect(cabinet.calls).toEqual(CABINET_CALLS);
  });

  it("case 5: the history returns the battery's 15 current values and the attested set string", async () => {
    const review = reviewed(await applyCatalogueReview(d1, input()))[0];
    const history = await getReviewHistory(d1, "batteries", BATTERY_ID);

    expect(history.table).toBe("batteries");
    expect(history.id).toBe(BATTERY_ID);
    expect(history.current?.reviewStatus).toBe("verified");
    expect(history.current?.lastReviewId).toBe(review.reviewId);
    expect(history.current?.name).toBe(`BR-${BATTERY}`);
    expect(Object.keys(history.current?.attested ?? {})).toEqual([...attestedColumnNames("batteries")]);
    expect(history.current?.attested).toEqual(attestedOfBattery());

    expect(history.records).toHaveLength(1);
    expect(history.records[0].attested?.discharge_rates).toBe(
      canonicalSetJson(DISCHARGE_RATES_SET, storedTuples()),
    );
  });

  it("case 6: setEqualSql evaluated on SQLite, in both directions", () => {
    const sql = `SELECT (${setEqualSql(DISCHARGE_RATES_SET, "?1", 2)}) AS equal`;
    const equal = (tuples: readonly (readonly number[])[]): boolean =>
      Number(rowsOf(db, sql, BATTERY_ID, JSON.stringify(tuples))[0].equal) === 1;

    const stored = storedTuples();
    expect(equal(stored)).toBe(true);
    expect(equal([...stored].reverse())).toBe(true);
    // INTEGER 10 against the stored REAL 10.0 compares numerically (F5).
    expect(equal([[1.75, 180, 10], [1.75, 60, 30.5], [1.8, 60, 27]])).toBe(true);
    expect(equal([[1.75, 60, 30.5], [1.75, 180, 10.5], [1.8, 60, 27]])).toBe(false);
    expect(equal(stored.slice(0, 2))).toBe(false);
    expect(equal([...stored, [1.9, 30, 45.25]])).toBe(false);
    expect(equal([])).toBe(false);
    expect(equal([[1.75, 180, 10.0000001], [1.75, 60, 30.5], [1.8, 60, 27]])).toBe(false);

    // An empty stored table equals an empty incoming set (a battery without discharge rows).
    run("INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, " +
      "nominal_capacity_ah, length_mm, width_mm, height_mm) VALUES (7150102, 1, 'BR-empty', 'VRLA', 12, 6, 150, 400, 200, 250)");
    expect(
      Number(rowsOf(db, sql, "7150102", JSON.stringify([]))[0].equal),
    ).toBe(1);
    expect(
      Number(rowsOf(db, sql, "7150102", JSON.stringify([[1.75, 60, 30.5]]))[0].equal),
    ).toBe(0);
  });
});

describe("the set descriptor", () => {
  it("is the batteries descriptor's one set, with three numeric columns", () => {
    expect(BATTERIES_DESCRIPTOR.sets).toEqual([DISCHARGE_RATES_SET]);
    expect(BATTERIES_DESCRIPTOR.integerIds).toBe(true);
    expect(BATTERIES_DESCRIPTOR.columns).toHaveLength(15);
    expect(DISCHARGE_RATES_SET.keyColumnCount).toBe(2);
    expect(DISCHARGE_RATES_SET.columns.map((column) => column.column)).toEqual([
      "end_voltage_vpc",
      "duration_minutes",
      "amps",
    ]);
  });
});
