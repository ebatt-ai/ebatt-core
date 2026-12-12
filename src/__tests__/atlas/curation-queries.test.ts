/**
 * EBATT-315 Sprint 4 — tests for the atlas product curation queries. Extends the
 * manufacturer-curation-queries FakeD1 shape to model TWO tables: curation (Map
 * upsert) and discharge_rates (array with all() list-read + batch() replace).
 * Fake timers make updated_at/entered_at deterministic.
 *
 * EBATT-492 — first() is now SQL-dispatched (like applyWrite()) so it can answer the
 * discharge-rate guard query out of the discharge array instead of the curation Map.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  getCuration,
  upsertCuration,
  getProductDischargeRates,
  replaceProductDischargeRates,
  hasReviewerEnteredDischargeRates,
} from "@/lib/atlas/curation-queries";
import { ATLAS_EXTRACTION_ENTERED_BY } from "@/lib/atlas/curation-schemas";

interface RawCuration {
  atlas_product_id: string;
  [col: string]: unknown;
}
interface RawDischarge {
  atlas_product_id: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
  entered_by: string;
  entered_at: string;
}

/** Bind order of the atlas_product_curation INSERT (mirrors curation-queries.ts). */
const CURATION_COLS = [
  "atlas_product_id", "cell_count", "length_mm", "width_mm", "height_mm",
  "weight_kg", "design_life_years", "product_range", "corrected_nominal_voltage",
  "corrected_capacity_ah", "chemistry_mapped", "chemistry_confirmed", "notes",
  "updated_by", "updated_at",
] as const;

class FakeD1 {
  curation = new Map<string, RawCuration>();
  discharge: RawDischarge[] = [];
  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }
  async batch(stmts: FakeStatement[]): Promise<{ success: boolean }[]> {
    for (const s of stmts) s.applyWrite();
    return stmts.map(() => ({ success: true }));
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
    // EBATT-492: SQL-dispatched, mirroring applyWrite() below. Without this branch
    // first() is table-blind — it would answer the discharge-rate guard query out of
    // the curation Map and never consult the bound entered_by argument, so the two
    // cases proving the guard does NOT over-trigger would pass while asserting
    // nothing. The curation lookup stays the fallback, so getCuration is untouched.
    if (this.sql.includes("FROM atlas_product_discharge_rates")) {
      const [id, machineIdentity] = this.args as [string, string];
      const hit = this.db.discharge.some(
        (r) => r.atlas_product_id === id && r.entered_by !== machineIdentity,
      );
      return hit ? ({ found: 1 } as unknown as T) : null;
    }
    return (this.db.curation.get(this.args[0] as string) ?? null) as unknown as
      | T
      | null;
  }
  async all<T = unknown>(): Promise<{ results: T }> {
    const id = this.args[0] as string;
    const rows = this.db.discharge
      .filter((r) => r.atlas_product_id === id)
      .sort(
        (a, b) =>
          a.end_voltage_vpc - b.end_voltage_vpc ||
          a.duration_minutes - b.duration_minutes,
      )
      .map(({ end_voltage_vpc, duration_minutes, amps }) => ({
        end_voltage_vpc,
        duration_minutes,
        amps,
      }));
    return { results: rows as unknown as T };
  }
  async run(): Promise<{ success: boolean }> {
    this.applyWrite();
    return { success: true };
  }
  applyWrite(): void {
    if (this.sql.includes("INSERT INTO atlas_product_curation")) {
      const row = { atlas_product_id: this.args[0] as string } as RawCuration;
      CURATION_COLS.forEach(
        (c, i) => ((row as Record<string, unknown>)[c] = this.args[i]),
      );
      this.db.curation.set(row.atlas_product_id, row);
    } else if (this.sql.includes("DELETE FROM atlas_product_discharge_rates")) {
      const id = this.args[0] as string;
      this.db.discharge = this.db.discharge.filter(
        (r) => r.atlas_product_id !== id,
      );
    } else if (this.sql.includes("INSERT INTO atlas_product_discharge_rates")) {
      const [id, ev, dm, amps, by, at] = this.args as [
        string,
        number,
        number,
        number,
        string,
        string,
      ];
      this.db.discharge.push({
        atlas_product_id: id,
        end_voltage_vpc: ev,
        duration_minutes: dm,
        amps,
        entered_by: by,
        entered_at: at,
      });
    }
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

describe("curation-queries (EBATT-315 Sprint 4)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T00:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("case 1: returns null curation for an unknown product", async () => {
    const db = new FakeD1();
    expect(await getCuration(asDb(db), "does-not-exist")).toBeNull();
  });

  it("case 2: upserts then updates in place (single row, new values + stamps)", async () => {
    const db = new FakeD1();
    await upsertCuration(
      asDb(db),
      "prod-1",
      { cell_count: 6, chemistry_confirmed: false },
      "rev-1",
    );
    const first = await getCuration(asDb(db), "prod-1");
    expect(first?.cell_count).toBe(6);
    expect(first?.updated_by).toBe("rev-1");

    vi.setSystemTime(new Date("2026-06-02T12:00:00.000Z"));
    await upsertCuration(
      asDb(db),
      "prod-1",
      { cell_count: 12, chemistry_confirmed: true },
      "rev-2",
    );
    const second = await getCuration(asDb(db), "prod-1");
    expect(db.curation.size).toBe(1); // updated in place, not duplicated
    expect(second?.cell_count).toBe(12);
    expect(second?.chemistry_confirmed).toBe(true);
    expect(second?.updated_by).toBe("rev-2");
    expect(second?.updated_at).toBe("2026-06-02T12:00:00.000Z");
    expect(second?.updated_at).not.toBe(first?.updated_at);
  });

  it("case 3: replaces discharge rates atomically (second PUT set fully replaces the first)", async () => {
    const db = new FakeD1();
    await replaceProductDischargeRates(
      asDb(db),
      "prod-1",
      [
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
        { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 50 },
      ],
      "rev-1",
    );
    expect((await getProductDischargeRates(asDb(db), "prod-1")).length).toBe(2);

    await replaceProductDischargeRates(
      asDb(db),
      "prod-1",
      [{ end_voltage_vpc: 1.85, duration_minutes: 30, amps: 200 }],
      "rev-2",
    );
    expect(await getProductDischargeRates(asDb(db), "prod-1")).toEqual([
      { end_voltage_vpc: 1.85, duration_minutes: 30, amps: 200 },
    ]);
    expect(db.discharge.length).toBe(1);
  });

  it("case 4: stamps updated_by (curation) and entered_by + ISO-8601 entered_at (discharge)", async () => {
    const db = new FakeD1();
    await upsertCuration(
      asDb(db),
      "prod-1",
      { chemistry_confirmed: false },
      "curator-x",
    );
    const cur = await getCuration(asDb(db), "prod-1");
    expect(cur?.updated_by).toBe("curator-x");
    expect(cur?.updated_at).toBe("2026-06-01T00:00:00.000Z");

    await replaceProductDischargeRates(
      asDb(db),
      "prod-1",
      [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 }],
      "entrant-y",
    );
    expect(db.discharge[0].entered_by).toBe("entrant-y");
    expect(db.discharge[0].entered_at).toBe("2026-06-01T00:00:00.000Z");
  });

  it("case 5: round-trips chemistry_confirmed true↔1 and returns absent numerics as undefined", async () => {
    const db = new FakeD1();
    await upsertCuration(
      asDb(db),
      "prod-1",
      { chemistry_confirmed: true, weight_kg: 30.5 },
      "rev-1",
    );
    expect(db.curation.get("prod-1")?.chemistry_confirmed).toBe(1); // stored as INTEGER
    const row = await getCuration(asDb(db), "prod-1");
    expect(row?.chemistry_confirmed).toBe(true);
    expect(row?.weight_kg).toBe(30.5);
    expect(row?.cell_count).toBeUndefined(); // SQL NULL → undefined, not null
    expect(row?.corrected_capacity_ah).toBeUndefined();
  });

  it("case 6: empty-set replace clears all discharge rows for the product", async () => {
    const db = new FakeD1();
    await replaceProductDischargeRates(
      asDb(db),
      "prod-1",
      [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 }],
      "rev-1",
    );
    await replaceProductDischargeRates(asDb(db), "prod-1", [], "rev-2");
    expect(await getProductDischargeRates(asDb(db), "prod-1")).toEqual([]);
    expect(db.discharge.length).toBe(0);
  });

  describe("hasReviewerEnteredDischargeRates (EBATT-492)", () => {
    /**
     * Rows are seeded DIRECTLY rather than via replaceProductDischargeRates so each
     * case states its own precondition and does not depend on that function's
     * correctness. Machine rows use ATLAS_EXTRACTION_ENTERED_BY, never the bare
     * string — that drift is exactly what the constant exists to prevent.
     */
    function seed(
      db: FakeD1,
      atlas_product_id: string,
      entered_by: string,
      duration_minutes = 60,
    ): void {
      db.discharge.push({
        atlas_product_id,
        end_voltage_vpc: 1.75,
        duration_minutes,
        amps: 100,
        entered_by,
        entered_at: "2026-06-01T00:00:00.000Z",
      });
    }

    it("case 8: false when the product has no discharge rows at all", async () => {
      const db = new FakeD1();
      expect(await hasReviewerEnteredDischargeRates(asDb(db), "prod-1")).toBe(
        false,
      );
    });

    it("case 9: false when the product holds ONLY machine (atlas-extraction) rows", async () => {
      const db = new FakeD1();
      seed(db, "prod-1", ATLAS_EXTRACTION_ENTERED_BY, 60);
      seed(db, "prod-1", ATLAS_EXTRACTION_ENTERED_BY, 120);
      expect(db.discharge.length).toBe(2); // the rows exist — the guard still says no
      expect(await hasReviewerEnteredDischargeRates(asDb(db), "prod-1")).toBe(
        false,
      );
    });

    it("case 10: true for one reviewer row, and true for a mixed machine+reviewer set", async () => {
      const reviewerOnly = new FakeD1();
      seed(reviewerOnly, "prod-1", "user-123");
      expect(
        await hasReviewerEnteredDischargeRates(asDb(reviewerOnly), "prod-1"),
      ).toBe(true);

      const mixed = new FakeD1();
      seed(mixed, "prod-1", ATLAS_EXTRACTION_ENTERED_BY, 60);
      seed(mixed, "prod-1", "user-123", 120);
      expect(await hasReviewerEnteredDischargeRates(asDb(mixed), "prod-1")).toBe(
        true,
      );
    });

    it("case 11: is scoped by product — a reviewer row on B does not guard A", async () => {
      const db = new FakeD1();
      seed(db, "prod-a", ATLAS_EXTRACTION_ENTERED_BY);
      seed(db, "prod-b", "user-123");
      expect(await hasReviewerEnteredDischargeRates(asDb(db), "prod-a")).toBe(
        false,
      );
      expect(await hasReviewerEnteredDischargeRates(asDb(db), "prod-b")).toBe(
        true,
      );
    });
  });
});
