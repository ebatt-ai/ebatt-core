/**
 * EBATT-317 Sprint 3 — tests for the atomic catalog writer `executePromotionBatch`.
 * `node:sqlite` / `better-sqlite3` are unavailable, so this uses a hand-rolled inline
 * FakeD1 (convention: promotion-queries.test.ts / curation-queries.test.ts) modeling
 * the four tables the writer touches plus the two load-bearing semantics: the
 * natural-key `ON CONFLICT` upsert (INSERT-or-UPDATE preserving `deactivated_at` /
 * `source_extraction_id`) and the `(SELECT id FROM batteries WHERE manufacturer_id = ?
 * AND model_name = ?)` subselect. Assertions are on final table contents, never on
 * timestamps (deterministic per quality-gates).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryDocumentRow } from "@/lib/batteries/document-schemas";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import {
  executePromotionBatch,
  type PromotionWriteInput,
} from "@/lib/atlas/promotion-writer";
import { DISCHARGE_LAPSE_NOTE } from "@/lib/batteries/discharge-writer";
import {
  createReviewDb,
  markBatteryVerified,
  rowsOf,
} from "../../lib/catalogue-review/__tests__/review-sqlite-harness";

interface BatteryRecord {
  id: number; manufacturer_id: number; model_name: string; product_range: string | null;
  chemistry: string; nominal_voltage: number; cell_count: number; nominal_capacity_ah: number;
  weight_kg: number | null; length_mm: number; width_mm: number; height_mm: number;
  design_life_years: number | null; tenant_id: string; source_atlas_product_id: string | null;
  source_extraction_id: number | null; deactivated_at: number | null;
  created_at: number; updated_at: number;
}
interface DischargeRow {
  battery_id: number | null; end_voltage_vpc: number; duration_minutes: number; amps: number;
}
interface DocRow {
  id: string; manufacturer_id: number; battery_id: number | null;
  source_url: string; sha256: string | null;
}
interface PromoRow {
  id: string; battery_id: number | null; prior_values_json: string | null; discharge_rows_copied: number;
}

// Indices of source_url / sha256 within the battery_documents column tail (after battery_id).
const DOC_TAIL_URL = 6;
const DOC_TAIL_SHA = 10;

class FakeD1 {
  batteries = new Map<string, BatteryRecord>();
  discharge: DischargeRow[] = [];
  documents: DocRow[] = [];
  promotions: PromoRow[] = [];
  /** Every prepared SQL string, in order: test 7 reads it to prove the statement order. */
  issued: string[] = [];
  private nextId = 1;

  prepare(sql: string): FakeStatement {
    this.issued.push(sql);
    return new FakeStatement(this, sql);
  }
  async batch(stmts: FakeStatement[]): Promise<{ success: boolean }[]> {
    for (const s of stmts) s.applyWrite();
    return stmts.map(() => ({ success: true }));
  }
  resolveBatteryId(mfr: number, model: string): number | null {
    return this.batteries.get(`${mfr}|${model}`)?.id ?? null;
  }
  seedBattery(rec: Partial<BatteryRecord> & { manufacturer_id: number; model_name: string }): void {
    const id = this.nextId++;
    this.batteries.set(`${rec.manufacturer_id}|${rec.model_name}`, {
      id, product_range: null, chemistry: "VRLA", nominal_voltage: 12, cell_count: 6,
      nominal_capacity_ah: 100, weight_kg: null, length_mm: 400, width_mm: 200,
      height_mm: 220, design_life_years: null, tenant_id: "ebatt",
      source_atlas_product_id: null, source_extraction_id: null, deactivated_at: null,
      created_at: 1000, updated_at: 1000, ...rec,
    });
  }
  upsertBattery(a: unknown[]): void {
    const key = `${a[0]}|${a[1]}`;
    const existing = this.batteries.get(key);
    if (existing) {
      // DO UPDATE: spec columns only; id/created_at/deactivated_at/source_extraction_id/tenant_id preserved.
      existing.product_range = a[2] as string | null;
      existing.chemistry = a[3] as string;
      existing.nominal_voltage = a[4] as number;
      existing.cell_count = a[5] as number;
      existing.nominal_capacity_ah = a[6] as number;
      existing.weight_kg = a[7] as number | null;
      existing.length_mm = a[8] as number;
      existing.width_mm = a[9] as number;
      existing.height_mm = a[10] as number;
      existing.design_life_years = a[11] as number | null;
      existing.source_atlas_product_id = a[13] as string | null;
      return;
    }
    this.seedBattery({
      manufacturer_id: a[0] as number, model_name: a[1] as string,
      product_range: a[2] as string | null, chemistry: a[3] as string,
      nominal_voltage: a[4] as number, cell_count: a[5] as number,
      nominal_capacity_ah: a[6] as number, weight_kg: a[7] as number | null,
      length_mm: a[8] as number, width_mm: a[9] as number, height_mm: a[10] as number,
      design_life_years: a[11] as number | null, tenant_id: a[12] as string,
      source_atlas_product_id: a[13] as string | null,
    });
  }
  insertDocument(scoped: boolean, a: unknown[]): void {
    const id = a[0] as string;
    const manufacturerId = a[1] as number;
    const batteryId = scoped
      ? this.resolveBatteryId(a[2] as number, a[3] as string)
      : (a[2] as number | null);
    const tail = a.slice(scoped ? 4 : 3);
    const sourceUrl = tail[DOC_TAIL_URL] as string;
    const sha256 = (tail[DOC_TAIL_SHA] as string | null) ?? null;
    const dup = this.documents.some((d) => {
      const sameScope =
        batteryId === null ? d.battery_id === null && d.manufacturer_id === manufacturerId : d.battery_id === batteryId;
      return sameScope && (d.source_url === sourceUrl || (sha256 !== null && d.sha256 === sha256));
    });
    if (!dup) this.documents.push({ id, manufacturer_id: manufacturerId, battery_id: batteryId, source_url: sourceUrl, sha256 });
  }
}

class FakeStatement {
  private args: unknown[] = [];
  constructor(
    private db: FakeD1,
    private sql: string,
  ) {}
  bind(...values: unknown[]): this {
    this.args = values;
    return this;
  }
  async first<T = unknown>(): Promise<T | null> {
    // Only the post-batch read-back calls first(): SELECT id FROM batteries WHERE natural key.
    const id = this.db.resolveBatteryId(this.args[0] as number, this.args[1] as string);
    return (id === null ? null : { id }) as unknown as T | null;
  }
  async run(): Promise<{ success: boolean }> {
    this.applyWrite();
    return { success: true };
  }
  applyWrite(): void {
    const sql = this.sql;
    const a = this.args;
    if (sql.includes("INSERT INTO batteries")) {
      this.db.upsertBattery(a);
    } else if (sql.includes("DELETE FROM discharge_rates")) {
      const bid = this.db.resolveBatteryId(a[0] as number, a[1] as string);
      this.db.discharge = this.db.discharge.filter((r) => r.battery_id !== bid);
    } else if (sql.includes("INSERT INTO discharge_rates")) {
      this.db.discharge.push({
        battery_id: this.db.resolveBatteryId(a[0] as number, a[1] as string),
        end_voltage_vpc: a[2] as number,
        duration_minutes: a[3] as number,
        amps: a[4] as number,
      });
    } else if (sql.includes("INSERT OR IGNORE INTO battery_documents")) {
      this.db.insertDocument(sql.includes("SELECT id FROM batteries"), a);
    } else if (sql.includes("INSERT INTO atlas_promotions")) {
      this.db.promotions.push({
        id: a[0] as string,
        battery_id: this.db.resolveBatteryId(a[3] as number, a[4] as string),
        discharge_rows_copied: a[9] as number,
        prior_values_json: (a[13] as string | null) ?? null,
      });
    }
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

/** A battery_documents row with sensible defaults. `battery_id: null` => manufacturer-
 *  level; a non-null value marks battery-scoped (the writer overrides it via subselect). */
function makeDoc(overrides: Partial<BatteryDocumentRow> = {}): BatteryDocumentRow {
  return {
    id: "doc-1", manufacturer_id: 7, battery_id: 999, document_type: "datasheet",
    cert_standard: null, title: null, issuer: null, issued_date: null,
    expires_date: null, source_url: "https://example.com/doc-1.pdf",
    atlas_certificate_id: null, atlas_citation_id: null, r2_key: null, sha256: null,
    size_bytes: null, mime_type: null, tenant_id: "ebatt", created_at: 1000,
    ...overrides,
  };
}

/** A full PromotionWriteInput with defaults (3 discharge rows, no docs). */
function makeInput(overrides: Partial<PromotionWriteInput> = {}): PromotionWriteInput {
  return {
    tenantId: "ebatt", manufacturerId: 7, modelName: "GX-100", chemistry: "VRLA",
    nominalVoltage: 12, cellCount: 6, nominalCapacityAh: 100, weightKg: 30,
    lengthMm: 400, widthMm: 200, heightMm: 220, designLifeYears: 20, productRange: "GX",
    sourceAtlasProductId: "atlas-prod-1",
    dischargeRates: [
      { end_voltage_vpc: 1.8, duration_minutes: 60, amps: 90 },
      { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 50 },
      { end_voltage_vpc: 1.7, duration_minutes: 240, amps: 28 },
    ],
    documents: [],
    promotion: {
      id: "promo-1", atlas_product_id: "atlas-prod-1", atlas_manufacturer_id: "atlas-mfr-1",
      promoted_by: "user-1", promoted_by_email: "u1@ebatt.ai",
      promoted_at: "2026-07-16T00:00:00.000Z", chemistry_mapped: "VRLA",
      discharge_rows_copied: 3, documents_mirrored: 0, documents_linked: 1,
      stage_flip_result: "flipped", prior_values_json: null, notes: null,
    },
    ...overrides,
  };
}

describe("promotion-writer (EBATT-317 Sprint 3)", () => {
  it("case A: fresh insert creates battery + rates + docs + audit in one batch", async () => {
    const db = new FakeD1();
    const input = makeInput({
      documents: [makeDoc({ id: "doc-A", source_url: "https://ex.com/a.pdf" })],
    });
    const { batteryId } = await executePromotionBatch(asDb(db), input);
    expect(db.batteries.size).toBe(1);
    const bat = db.batteries.get("7|GX-100")!;
    expect(batteryId).toBe(bat.id);
    expect(bat.chemistry).toBe("VRLA");
    expect(bat.nominal_capacity_ah).toBe(100);
    expect(bat.source_atlas_product_id).toBe("atlas-prod-1");
    expect(bat.tenant_id).toBe("ebatt");
    expect(db.discharge.filter((r) => r.battery_id === bat.id).length).toBe(3);
    expect(db.documents).toHaveLength(1);
    expect(db.documents[0].battery_id).toBe(bat.id); // subselect resolved, not the 999 placeholder
    expect(db.promotions).toHaveLength(1);
    expect(db.promotions[0].battery_id).toBe(bat.id);
  });

  it("case B: re-run updates specs, replaces rates exactly, dedups docs, appends a 2nd audit row", async () => {
    const db = new FakeD1();
    await executePromotionBatch(
      asDb(db),
      makeInput({ documents: [makeDoc({ id: "doc-A", source_url: "https://ex.com/a.pdf" })] }),
    );
    await executePromotionBatch(
      asDb(db),
      makeInput({
        chemistry: "LiFePO4",
        nominalCapacityAh: 200,
        dischargeRates: [{ end_voltage_vpc: 1.6, duration_minutes: 30, amps: 150 }],
        documents: [
          makeDoc({ id: "doc-A2", source_url: "https://ex.com/a.pdf" }), // duplicate source_url -> OR IGNORE
          makeDoc({ id: "doc-B", source_url: "https://ex.com/b.pdf" }), // new
        ],
        promotion: { ...makeInput().promotion, id: "promo-2" },
      }),
    );
    expect(db.batteries.size).toBe(1);
    const bat = db.batteries.get("7|GX-100")!;
    expect(bat.chemistry).toBe("LiFePO4"); // specs updated in place
    expect(bat.nominal_capacity_ah).toBe(200);
    const rates = db.discharge.filter((r) => r.battery_id === bat.id);
    expect(rates).toHaveLength(1); // exact replace (DELETE + re-INSERT)
    expect(rates[0].amps).toBe(150);
    expect(db.documents.map((d) => d.source_url).sort()).toEqual([
      "https://ex.com/a.pdf",
      "https://ex.com/b.pdf",
    ]); // doc-A2 deduped by (battery_id, source_url)
    expect(db.promotions).toHaveLength(2); // second audit row appended, never upserted
  });

  it("case C: conflict-update does NOT clear deactivated_at / source_extraction_id", async () => {
    const db = new FakeD1();
    db.seedBattery({
      manufacturer_id: 7, model_name: "GX-100", chemistry: "VRLA",
      nominal_capacity_ah: 100, deactivated_at: 555, source_extraction_id: 888,
    });
    const seededId = db.batteries.get("7|GX-100")!.id;

    await executePromotionBatch(
      asDb(db),
      makeInput({
        chemistry: "NiCd",
        nominalCapacityAh: 175,
        promotion: { ...makeInput().promotion, prior_values_json: '{"chemistry":"VRLA"}' },
      }),
    );
    const bat = db.batteries.get("7|GX-100")!;
    expect(bat.id).toBe(seededId); // same row updated in place
    expect(bat.deactivated_at).toBe(555); // preserved by DO UPDATE column list
    expect(bat.source_extraction_id).toBe(888); // preserved
    expect(bat.chemistry).toBe("NiCd"); // spec columns updated
    expect(bat.nominal_capacity_ah).toBe(175);
    expect(db.promotions[0].prior_values_json).toBe('{"chemistry":"VRLA"}');
  });

  it("case D: manufacturer-level doc lands with battery_id NULL; battery-scoped resolves the id", async () => {
    const db = new FakeD1();
    await executePromotionBatch(
      asDb(db),
      makeInput({
        documents: [
          makeDoc({ id: "doc-mfr", battery_id: null, source_url: "https://ex.com/iso.pdf" }),
          makeDoc({ id: "doc-bat", battery_id: 999, source_url: "https://ex.com/ds.pdf" }),
        ],
      }),
    );
    const bat = db.batteries.get("7|GX-100")!;
    const mfrDoc = db.documents.find((d) => d.id === "doc-mfr")!;
    const batDoc = db.documents.find((d) => d.id === "doc-bat")!;
    expect(mfrDoc.battery_id).toBeNull();
    expect(batDoc.battery_id).toBe(bat.id);
  });

  it("test 7: an existing battery is read first, and three lapse statements run before the DELETE", async () => {
    const db = new FakeD1();
    await executePromotionBatch(asDb(db), makeInput());
    db.issued.length = 0;

    await executePromotionBatch(
      asDb(db),
      makeInput({
        dischargeRates: [{ end_voltage_vpc: 1.6, duration_minutes: 30, amps: 150 }],
      }),
    );

    // The one read is BEFORE the batch, never inside it.
    expect(db.issued[0]).toContain("SELECT id FROM batteries WHERE manufacturer_id = ?");

    const upsert = db.issued.findIndex((sql) => sql.includes("INSERT INTO batteries"));
    const remove = db.issued.findIndex((sql) => sql.includes("DELETE FROM discharge_rates"));
    expect(upsert).toBeGreaterThanOrEqual(0);
    expect(remove).toBeGreaterThan(upsert);

    const between = db.issued.slice(upsert + 1, remove);
    expect(between).toHaveLength(3);
    expect(between[0]).toContain("spec_table, spec_id, action, status_before, status_after");
    expect(between[1]).toContain("UPDATE batteries SET review_status = 'unreviewed'");
    expect(between[2]).toContain("UPDATE products SET review_status = 'unreviewed'");
  });
});

/**
 * EBATT-715 Sprint 4 (spec test 4, plan D4): the promotion's lapse behaviour on real SQLite.
 * "One lapse, not two" is the property under test: the upsert's 0103 nameplate trigger runs first,
 * then the discharge-table lapse statements see an already-unreviewed row and record nothing.
 */
describe("promotion-writer — a real SQLite review (EBATT-715 Sprint 4)", () => {
  let db: SqliteDb;
  let d1: D1Database;
  /** Each promotion appends an audit row keyed by id, so every run in a case needs its own. */
  let promoSeq = 0;

  beforeEach(() => {
    ({ db, d1 } = createReviewDb());
    promoSeq = 0;
  });

  afterEach(() => {
    db.close();
  });

  /** The harness seeds manufacturer 1 (Eltek); every other parent row comes from the promotion. */
  const input = (overrides: Partial<PromotionWriteInput> = {}): PromotionWriteInput =>
    makeInput({
      manufacturerId: 1,
      promotion: { ...makeInput().promotion, id: `promo-${++promoSeq}` },
      ...overrides,
    });

  function batteryId(): number {
    return Number(
      rowsOf(
        db,
        "SELECT id FROM batteries WHERE manufacturer_id = 1 AND model_name = 'GX-100'",
      )[0].id,
    );
  }

  function batteryStatus(): string {
    return rowsOf(
      db,
      "SELECT review_status FROM batteries WHERE manufacturer_id = 1 AND model_name = 'GX-100'",
    )[0].review_status as string;
  }

  function productStatus(): string {
    return rowsOf(db, "SELECT review_status FROM products WHERE id = ?", `prd_bat_${batteryId()}`)[0]
      .review_status as string;
  }

  function records(): number {
    return Number(
      rowsOf(
        db,
        "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ?",
        String(batteryId()),
      )[0].n,
    );
  }

  function lapses(): number {
    return Number(
      rowsOf(
        db,
        "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? AND action = 'lapse'",
        String(batteryId()),
      )[0].n,
    );
  }

  /** Promote once, then leave the battery and its product verified (Sprint 3's reviewer action). */
  async function promoteAndVerify(): Promise<void> {
    await executePromotionBatch(d1, input());
    markBatteryVerified(db, batteryId());
    expect(batteryStatus()).toBe("verified");
    expect(productStatus()).toBe("verified");
  }

  it("a fresh product inserts unreviewed with no record", async () => {
    const { batteryId: id } = await executePromotionBatch(d1, input());

    expect(batteryStatus()).toBe("unreviewed");
    expect(productStatus()).toBe("unreviewed");
    expect(rowsOf(
      db,
      "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ?",
      String(id),
    )[0].n).toBe(0);
  });

  it("an unchanged nameplate and table keep the battery verified with no record", async () => {
    await promoteAndVerify();
    const before = records();

    await executePromotionBatch(d1, input());

    expect(batteryStatus()).toBe("verified");
    expect(productStatus()).toBe("verified");
    expect(records()).toBe(before);
  });

  it("a changed table lapses it with one record", async () => {
    await promoteAndVerify();
    const before = lapses();

    await executePromotionBatch(
      d1,
      input({ dischargeRates: [{ end_voltage_vpc: 1.6, duration_minutes: 30, amps: 150 }] }),
    );

    expect(batteryStatus()).toBe("unreviewed");
    expect(productStatus()).toBe("unreviewed");
    expect(lapses()).toBe(before + 1);
    const record = rowsOf(
      db,
      "SELECT note, status_before FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ? ORDER BY id DESC LIMIT 1",
      String(batteryId()),
    )[0];
    expect(record.note).toBe(DISCHARGE_LAPSE_NOTE);
    expect(record.status_before).toBe("verified");
    expect(
      rowsOf(db, "SELECT amps FROM discharge_rates WHERE battery_id = ?", batteryId()),
    ).toEqual([{ amps: 150 }]);
  });

  it("a changed nameplate and a changed table record one lapse, not two", async () => {
    await promoteAndVerify();
    const before = lapses();

    await executePromotionBatch(
      d1,
      input({
        nominalCapacityAh: 160,
        dischargeRates: [{ end_voltage_vpc: 1.6, duration_minutes: 30, amps: 150 }],
      }),
    );

    expect(batteryStatus()).toBe("unreviewed");
    expect(lapses()).toBe(before + 1);
  });
});
