/**
 * EBATT-714 Sprint 3 (spec §5 Sprint 3 cases 1–7; plan Phase 3.4): the review queue read model on
 * real SQLite through ../review-sqlite-harness (0097, 0102 and the seed applied).
 *
 * The harness seeds `pc-a`/`pc-b` under manufacturer 1 'Eltek' and `cab-a` with a NULL TEXT
 * manufacturer id (A9). A lapse is produced by the shipped trigger: one plain UPDATE of an attested
 * column on a verified row is enough, so no `buildLapseStatements` call appears here.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database, D1PreparedStatement, R2Bucket } from "@/lib/cloudflare-types";
import { attestedColumnNames, REVIEW_DESCRIPTORS } from "../descriptors";
import { DISCHARGE_RATES_SET } from "../descriptors/batteries";
import { getReviewQueue, QUEUE_PAGE_MAX } from "../queue";
import { applyCatalogueReview } from "../review-write";
import type { AttestedValue } from "../types";
import { storeUploadedEvidence } from "@/lib/products/evidence-store";
import { createReviewDb, ids, rowsOf } from "./review-sqlite-harness";

type Table = "power_components" | "cabinets" | "batteries" | "dc_systems";

/** EBATT-718: six discharge cells for a fixture battery; the F8 column list from the Sprint 2 route test. */
const RATES = [[1.75, 60, 100], [1.75, 120, 60], [1.75, 240, 35], [1.8, 60, 90], [1.8, 120, 55], [1.8, 240, 32]] as const;
/** The same six tuples in an order the read model's `ORDER BY` must undo (Sprint 6, D6-9(a)). */
const SHUFFLED_RATES = [RATES[4], RATES[0], RATES[5], RATES[2], RATES[1], RATES[3]] as const;

function insertBattery(id: number, model: string, rates: readonly (readonly number[])[]): void {
  run(
    `INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c)
     VALUES (?, 1, ?, 'EBATT718', 'VRLA', 12, 6, 150, 55.5, 330, 171, 220, 10, NULL, NULL, NULL)`,
    id, model,
  );
  for (const rate of rates) {
    run("INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES (?, ?, ?, ?)", id, rate[0], rate[1], rate[2]);
  }
}

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const EVIDENCE = {
  documentId: null,
  title: "RA-714 datasheet",
  documentDate: "2026-10-01",
  sourceUrl: "https://example.test/ra-714.pdf",
  sha256: null,
};

let sqlite: ReturnType<typeof createReviewDb>;

beforeEach(() => {
  sqlite = createReviewDb();
});

afterEach(() => {
  sqlite.db.close();
});

function run(sql: string, ...args: unknown[]): void {
  const statement = sqlite.db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

function insertManufacturer(id: number, name: string): void {
  run("INSERT INTO manufacturers (id, name, vendor_type) VALUES (?, ?, 'dc_system')", id, name);
}

function insertComponent(id: string, manufacturerId: number, modelNumber: string, name: string): void {
  run(
    `INSERT INTO power_components (id, component_type, manufacturer_id, model_number, name, source_citation, data_vintage)
     VALUES (?, 'subrack', ?, ?, ?, 'fixture', 'ra-2026-11')`,
    id, manufacturerId, modelNumber, name,
  );
}

/** The row's own attested columns, as SQLite returns them (number columns stay numbers). */
function attestedOf(table: Table, id: string): Record<string, AttestedValue> {
  const row = rowsOf(sqlite.db, `SELECT * FROM ${table} WHERE id = ?`, id)[0];
  return Object.fromEntries(
    attestedColumnNames(table).map((column) => [column, (row[column] ?? null) as AttestedValue]),
  );
}

async function queue(table: Table, status: "unreviewed" | "verified" | "flagged", extra: { limit?: number; offset?: number } = {}) {
  return getReviewQueue(sqlite.d1, { table, status, limit: extra.limit ?? QUEUE_PAGE_MAX, offset: extra.offset ?? 0 });
}

/** Verify one component through the shipped write path; returns its attested values. */
async function verify(id: string): Promise<Record<string, AttestedValue>> {
  const attested = attestedOf("power_components", id);
  const outcome = await applyCatalogueReview(sqlite.d1, {
    table: "power_components",
    status: "verified",
    rows: [{ id, attested }],
    evidence: EVIDENCE,
    note: null,
    reviewer: { userId: ids.op, email: "op@example.test" },
  });
  expect(outcome.kind).toBe("reviewed");
  return attested;
}

/** The harness adapter with every `.bind(...)` arity recorded, for the D1 100-bind cap. */
function recording(inner: D1Database): { d1: D1Database; binds: number[] } {
  const binds: number[] = [];
  const prepare = (sql: string): D1PreparedStatement => {
    const statement = inner.prepare(sql);
    return { ...statement, bind: (...values: unknown[]) => { binds.push(values.length); return statement.bind(...values); } };
  };
  return { d1: { ...inner, prepare } as D1Database, binds };
}

/** uploadAndFinalize reads only `head` (null proves the PUT path) and `put`. */
function fakeBucket(): R2Bucket {
  return {
    head: async () => null,
    put: async (key: string) => ({ key, size: PDF.byteLength, etag: "x", uploaded: new Date() }),
  } as unknown as R2Bucket;
}

describe("getReviewQueue (real SQLite, 0102 applied)", () => {
  it("case 1: lists three rows of two manufacturers, ordered, typed and labelled", async () => {
    insertManufacturer(2, "Vertiv");
    insertComponent("pc-c", 2, "PC-C", "Component C");

    const result = await queue("power_components", "unreviewed");

    expect(result.rows.map((row) => row.id)).toEqual(["pc-a", "pc-b", "pc-c"]);
    expect(result.rows[0].brand).toEqual({ manufacturerId: "1", name: "Eltek" });
    expect(result.total).toBe(3);
    expect(result.columns).toEqual(REVIEW_DESCRIPTORS.power_components.columns);
    expect(result.rows[0].attested.manufacturer_id).toBe(1);
    expect(result.rows[0].attested.model_number).toBe("PC-A");
    expect(Object.keys(result.rows[0].attested).sort()).toEqual([...attestedColumnNames("power_components")].sort());
  });

  it("case 2: narrows rows and total to one manufacturer and lists brand counts for all", async () => {
    insertManufacturer(2, "Vertiv");
    insertComponent("pc-c", 2, "PC-C", "Component C");

    const result = await getReviewQueue(sqlite.d1, {
      table: "power_components", status: "unreviewed", manufacturerId: "2", limit: QUEUE_PAGE_MAX, offset: 0,
    });

    expect(result.rows.map((row) => row.id)).toEqual(["pc-c"]);
    expect(result.total).toBe(1);
    expect(result.brands).toEqual([
      { manufacturerId: "1", name: "Eltek", rows: 2 },
      { manufacturerId: "2", name: "Vertiv", rows: 1 },
    ]);
  });

  it("case 3: a stored evidence document reaches the latest record", async () => {
    const pending = await queue("power_components", "unreviewed");
    const pcA = pending.rows.find((row) => row.id === ids.pcA);
    if (pcA === undefined) throw new Error("pc-a missing from the queue");
    const stored = await storeUploadedEvidence(
      sqlite.d1,
      fakeBucket(),
      { documentType: "datasheet", title: "RA-714 evidence", issuedDate: "2026-10-01" },
      PDF.buffer as ArrayBuffer,
    );
    expect(stored.kind).toBe("stored");
    if (stored.kind !== "stored") return;

    const outcome = await applyCatalogueReview(sqlite.d1, {
      table: "power_components",
      status: "verified",
      rows: [{ id: ids.pcA, attested: pcA.attested }],
      evidence: { documentId: stored.document.id, title: null, documentDate: null, sourceUrl: null, sha256: null },
      note: null,
      reviewer: { userId: ids.op, email: "op@example.test" },
    });
    expect(outcome.kind).toBe("reviewed");

    expect((await queue("power_components", "unreviewed")).total).toBe(1);
    const verified = await queue("power_components", "verified");
    expect(verified.total).toBe(1);
    expect(verified.rows[0].id).toBe(ids.pcA);
    expect(verified.rows[0].latestReview?.evidence.documentId).toBe(stored.document.id);
    expect(verified.rows[0].latestReview?.evidence.title).toBe("RA-714 evidence");
    expect(verified.rows[0].latestReview?.evidence.documentDate).toBe("2026-10-01");
    expect(verified.rows[0].lapsed).toBe(false);
  });

  it("case 4: an attested change lapses the row back to unreviewed and is counted", async () => {
    await verify(ids.pcA);
    run("UPDATE power_components SET model_number = 'PC-A2' WHERE id = 'pc-a'");

    const unreviewed = await queue("power_components", "unreviewed");
    const pcA = unreviewed.rows.find((row) => row.id === ids.pcA);
    expect(pcA?.lapsed).toBe(true);
    expect(pcA?.latestReview?.action).toBe("lapse");

    const counts = unreviewed.counts.find((entry) => entry.table === "power_components");
    expect(counts).toMatchObject({ lapsed: 1, unreviewed: 2, verified: 0 });
  });

  it("case 5: cabinets group by their stored TEXT key with no manufacturer name", async () => {
    run("UPDATE cabinets SET manufacturer_id = 'mf_714' WHERE id = 'cab-a'");

    const cabinets = await queue("cabinets", "unreviewed");

    expect(cabinets.rows[0].brand).toEqual({ manufacturerId: "mf_714", name: null });
    expect(cabinets.counts.map((entry) => entry.table)).toEqual([
      "power_components",
      "cabinets",
      "batteries",
      "dc_systems",
    ]);
    expect(cabinets.counts.map((entry) => entry.label)).toEqual([
      "Power components",
      "Cabinets",
      "Batteries",
      "DC standard systems",
    ]);
  });

  it("EBATT-725 case 1: a dc_systems page names the row by system_code and carries the 23 values", async () => {
    run(
      `INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
        charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
        charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
        battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
        charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
        country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
        manufacturer_id, system_code, status, publisher_org_id)
       VALUES (7250201, 48, 100, 200, 2100, 800, 800, 'Charger enclosure', 2100, 1200, 800,
        'Battery enclosure', 3, 3, 32, 'Kereru Power', 'New Zealand', '1.342051, 103.942513', 1000,
        'AUD', '2026', 1, 'RA725-Q', 'published', 'org_ebatt')`,
    );

    const result = await queue("dc_systems", "unreviewed");

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].name).toBe("RA725-Q");
    expect(result.rows[0].brand).toEqual({ manufacturerId: "1", name: "Eltek" });
    expect(Object.keys(result.rows[0].attested).sort()).toEqual([...attestedColumnNames("dc_systems")].sort());
    expect(result.rows[0].attested.capacity_rate_hours).toBeNull();
    expect(result.rows[0].latestReview).toBeNull();
    expect(result.columns).toEqual(REVIEW_DESCRIPTORS.dc_systems.columns);
    const counts = result.counts.find((entry) => entry.table === "dc_systems");
    expect(counts).toMatchObject({ unreviewed: 1, verified: 0, flagged: 0, lapsed: 0 });
  });

  it("case 6: pages 50 verified rows and keeps every statement inside the 100-bind cap", async () => {
    for (let index = 1; index <= 50; index += 1) {
      insertComponent(`bulk-${index}`, 1, `BULK-${index}`, `Bulk ${index}`);
    }
    for (const start of [1, 26]) {
      const rows = Array.from({ length: 25 }, (_, offset) => `bulk-${start + offset}`).map((id) => ({
        id,
        attested: attestedOf("power_components", id),
      }));
      const outcome = await applyCatalogueReview(sqlite.d1, {
        table: "power_components", status: "verified", rows, evidence: EVIDENCE, note: null,
        reviewer: { userId: ids.op, email: "op@example.test" },
      });
      expect(outcome.kind).toBe("reviewed");
    }

    const probe = recording(sqlite.d1);
    const page = await getReviewQueue(probe.d1, { table: "power_components", status: "verified", limit: 50, offset: 0 });
    expect(page.rows).toHaveLength(50);
    expect(page.rows.every((row) => row.latestReview !== null)).toBe(true);
    expect(page.total).toBe(50);
    expect(page.rows.map((row) => row.id)).not.toContain(ids.pcA);

    const second = await queue("power_components", "verified", { limit: 10, offset: 40 });
    expect(second.rows).toHaveLength(10);
    expect(second.total).toBe(50);

    expect(probe.binds).toContain(50);
    expect(probe.binds.every((count) => count <= 100)).toBe(true);
  });

  it("case 7: the queue's own attested values are accepted unchanged by the action", async () => {
    const pending = await queue("power_components", "unreviewed");
    const pcA = pending.rows.find((row) => row.id === ids.pcA);
    if (pcA === undefined) throw new Error("pc-a missing from the queue");

    const outcome = await applyCatalogueReview(sqlite.d1, {
      table: "power_components",
      status: "flagged",
      rows: [{ id: ids.pcA, attested: pcA.attested }],
      evidence: { documentId: null, title: null, documentDate: null, sourceUrl: null, sha256: null },
      note: "needs a second look",
      reviewer: { userId: ids.op, email: "op@example.test" },
    });

    expect(outcome.kind).toBe("reviewed");
  });

  it("EBATT-718 case 1: a batteries page carries each row's stored discharge table in key order", async () => {
    insertBattery(7180001, "EBATT718-12V150", SHUFFLED_RATES);
    insertBattery(7180002, "EBATT718-12V050", []);

    sqlite.issued.length = 0;
    const result = await queue("batteries", "unreviewed");

    const withTable = result.rows.find((row) => row.id === "7180001");
    const withoutTable = result.rows.find((row) => row.id === "7180002");
    expect(withTable?.sets?.discharge_rates).toEqual(RATES.map((rate) => [...rate]));
    expect(withoutTable?.sets?.discharge_rates).toEqual([]);
    expect(result.sets).toEqual([DISCHARGE_RATES_SET]);
    const rateSql = sqlite.issued.filter((sql) => sql.includes("FROM discharge_rates"));
    expect(rateSql).toHaveLength(1);
    expect(rateSql[0]?.trimEnd()).toMatch(/ORDER BY battery_id, end_voltage_vpc, duration_minutes$/);

    sqlite.issued.length = 0;
    const empty = await queue("batteries", "verified");
    expect(empty.rows).toEqual([]);
    expect(sqlite.issued.filter((sql) => sql.includes("FROM discharge_rates"))).toHaveLength(0);
  });

  it("EBATT-718 case 2: a power_components page carries no sets key and issues no discharge_rates statement", async () => {
    sqlite.issued.length = 0;
    const result = await queue("power_components", "unreviewed");

    expect(result.sets).toEqual([]);
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows.every((row) => !("sets" in row))).toBe(true);
    expect(sqlite.issued.filter((sql) => sql.includes("FROM discharge_rates"))).toHaveLength(0);
  });
});
