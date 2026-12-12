/**
 * EBATT-254 Sprint 4 — tests for the Atlas include-if-available resolver.
 *
 * Uses a hand-rolled D1Database fake (mirrors the convention in
 * src/__tests__/atlas/review-queries.test.ts:42-149): prepare/bind/all/first
 * routed by SQL fingerprint. Two tables matter here — atlas_manufacturers
 * (name → manufacturer_id) and atlas_certificates (manufacturer_id →
 * document_url). The HARD contract under test is NEVER-THROWS: every miss,
 * null battery, and DB error must degrade to all-unavailable.
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatterySnapshot } from "@/lib/project-context/types";
import { resolveManufacturerDocs } from "@/lib/packages/atlas-bundle";

interface MfrRow {
  manufacturer_id: string;
  name: string;
}
interface CertRow {
  manufacturer_id: string;
  document_url: string | null;
}

class FakeD1 {
  constructor(
    public manufacturers: MfrRow[] = [],
    public certificates: CertRow[] = [],
    /** When true, prepare throws — exercises the never-throws contract. */
    public prepareThrows = false,
  ) {}

  prepare(sql: string) {
    if (this.prepareThrows) throw new Error("simulated D1 prepare failure");
    return new FakeStatement(this, sql);
  }
}

class FakeStatement {
  private args: unknown[] = [];
  constructor(
    private db: FakeD1,
    private sql: string,
  ) {}

  bind(...values: unknown[]) {
    this.args = values;
    return this;
  }

  // atlas_manufacturers name lookup: bind(name) → first()
  async first<T = unknown>(): Promise<T | null> {
    const [name] = this.args as [string];
    const hit = this.db.manufacturers.find((m) => m.name === name);
    return (hit ? { manufacturer_id: hit.manufacturer_id } : null) as T | null;
  }

  // atlas_certificates projection: bind(manufacturer_id) → all()
  async all<T = unknown>(): Promise<{ results: T[] }> {
    const [manufacturerId] = this.args as [string];
    const results = this.db.certificates
      .filter(
        (c) => c.manufacturer_id === manufacturerId && c.document_url !== null,
      )
      .map((c) => ({ document_url: c.document_url }));
    return { results: results as unknown as T[] };
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

function battery(over: Partial<BatterySnapshot> = {}): BatterySnapshot {
  return {
    batteryId: "bat-1",
    model: "OPzV 1200",
    manufacturer: "Acme Cells",
    chemistry: "lead-acid",
    blockVoltageV: 2,
    cellCount: 6,
    capacityAh: 1200,
    dimensionsMm: { lengthMm: 200, widthMm: 100, heightMm: 400 },
    weightKg: 70,
    capturedAt: "2026-06-01T00:00:00.000Z",
    ...over,
  };
}

describe("resolveManufacturerDocs", () => {
  it("returns an available certificate when the manufacturer + cert document exist", async () => {
    const db = asDb(
      new FakeD1(
        [{ manufacturer_id: "m-1", name: "Acme Cells" }],
        [{ manufacturer_id: "m-1", document_url: "https://atlas/cert.pdf" }],
      ),
    );

    const out = await resolveManufacturerDocs(db, battery());

    expect(out).toHaveLength(2);
    const [cert, datasheet] = out;
    expect(cert.kind).toBe("certificate");
    expect(cert.available).toBe(true);
    expect(cert.source).toEqual({ kind: "url", url: "https://atlas/cert.pdf" });
    expect(cert.note).toBeNull();
    // Datasheet is always unavailable by design (no Atlas column).
    expect(datasheet.kind).toBe("datasheet");
    expect(datasheet.available).toBe(false);
    expect(datasheet.source).toBeNull();
    expect(datasheet.note).not.toBeNull();
  });

  it("degrades to all-unavailable on a manufacturer name miss", async () => {
    const db = asDb(
      new FakeD1(
        [{ manufacturer_id: "m-1", name: "Some Other Maker" }],
        [{ manufacturer_id: "m-1", document_url: "https://atlas/cert.pdf" }],
      ),
    );

    const out = await resolveManufacturerDocs(db, battery());

    expect(out).toHaveLength(2);
    expect(out.every((e) => e.available === false)).toBe(true);
    expect(out.every((e) => e.source === null)).toBe(true);
    expect(out.every((e) => e.note !== null)).toBe(true);
    // Deterministic order is preserved even on a miss.
    expect(out.map((e) => e.kind)).toEqual(["certificate", "datasheet"]);
  });

  it("does NOT throw when db.prepare throws — never-throws contract", async () => {
    const db = asDb(new FakeD1([], [], /* prepareThrows */ true));

    await expect(resolveManufacturerDocs(db, battery())).resolves.toEqual([
      expect.objectContaining({ kind: "certificate", available: false }),
      expect.objectContaining({ kind: "datasheet", available: false }),
    ]);
  });

  it("returns all-unavailable for a null battery without touching the DB", async () => {
    let prepared = false;
    const db = {
      prepare() {
        prepared = true;
        throw new Error("should not be called");
      },
    } as unknown as D1Database;

    const out = await resolveManufacturerDocs(db, null);

    expect(prepared).toBe(false);
    expect(out).toHaveLength(2);
    expect(out.every((e) => e.available === false)).toBe(true);
    expect(out.map((e) => e.kind)).toEqual(["certificate", "datasheet"]);
  });

  it("classifies a non-URL document_url as an R2 source", async () => {
    const db = asDb(
      new FakeD1(
        [{ manufacturer_id: "m-2", name: "Acme Cells" }],
        [{ manufacturer_id: "m-2", document_url: "datasheets/m-2/cert.pdf" }],
      ),
    );

    const out = await resolveManufacturerDocs(db, battery());
    const cert = out[0];

    expect(cert.available).toBe(true);
    expect(cert.source).toEqual({
      kind: "r2",
      bucket: "DATASHEET_STORAGE",
      key: "datasheets/m-2/cert.pdf",
    });
  });
});
