/**
 * EBATT-315 Sprint 5 — tests for the battery_documents queries. Stateful FakeD1
 * models the table as an array and REPLICATES migration 0066's INSERT-OR-IGNORE
 * dedup across BOTH unique scopes (this is the crux — see Sprint-5 plan R3):
 *   - battery-scoped   (battery_id !== null): UNIQUE (battery_id, source_url) and
 *     UNIQUE (battery_id, sha256).
 *   - manufacturer-level (battery_id === null): the partial unique indexes
 *     ux_battdocs_mfr_source_nullbatt / ux_battdocs_mfr_sha_nullbatt, scoped
 *     WHERE battery_id IS NULL — because SQLite treats each NULL battery_id as
 *     distinct in a plain UNIQUE, a naive (battery_id, source_url) fake would
 *     WRONGLY fail to dedup manufacturer-level docs. The two scopes are modelled
 *     separately below.
 */
import { describe, it, expect } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  insertDocumentIgnore,
  listDocumentsByBattery,
  getDocumentById,
} from "@/lib/batteries/document-queries";
import type { BatteryDocumentRow } from "@/lib/batteries/document-schemas";

/** Bind order of the battery_documents INSERT (mirrors document-queries.ts). */
const DOC_COLS = [
  "id", "manufacturer_id", "battery_id", "document_type", "cert_standard", "title",
  "issuer", "issued_date", "expires_date", "source_url", "atlas_certificate_id",
  "atlas_citation_id", "r2_key", "sha256", "size_bytes", "mime_type", "tenant_id",
  "created_at",
] as const;

class FakeD1 {
  documents: BatteryDocumentRow[] = [];
  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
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
    // Only getDocumentById uses first(): WHERE id = ?.
    const id = this.args[0] as string;
    return (this.db.documents.find((r) => r.id === id) ?? null) as T | null;
  }
  async all<T = unknown>(): Promise<{ results: T }> {
    // Only listDocumentsByBattery uses all(): WHERE battery_id = ?, ordered.
    const batteryId = this.args[0] as number;
    const rows = this.db.documents
      .filter((r) => r.battery_id === batteryId)
      .sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
    return { results: rows as unknown as T };
  }
  async run(): Promise<{ success: boolean }> {
    const row = {} as Record<string, unknown>;
    DOC_COLS.forEach((c, i) => (row[c] = this.args[i]));
    const candidate = row as unknown as BatteryDocumentRow;
    if (!this.conflicts(candidate)) this.db.documents.push(candidate);
    return { success: true };
  }
  /** True iff an existing row conflicts under the scope's unique constraint(s). */
  private conflicts(c: BatteryDocumentRow): boolean {
    return this.db.documents.some((r) => {
      const sameScope =
        c.battery_id === null
          ? r.battery_id === null && r.manufacturer_id === c.manufacturer_id
          : r.battery_id === c.battery_id;
      if (!sameScope) return false;
      const sourceClash = r.source_url === c.source_url;
      const shaClash =
        r.sha256 !== null && c.sha256 !== null && r.sha256 === c.sha256;
      return sourceClash || shaClash;
    });
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

/** A full BatteryDocumentRow with sensible defaults; override any field per case. */
function makeDoc(overrides: Partial<BatteryDocumentRow> = {}): BatteryDocumentRow {
  return {
    id: "doc-1",
    manufacturer_id: 1,
    battery_id: 10,
    document_type: "datasheet",
    cert_standard: null,
    title: null,
    issuer: null,
    issued_date: null,
    expires_date: null,
    source_url: "https://example.com/doc.pdf",
    atlas_certificate_id: null,
    atlas_citation_id: null,
    r2_key: null,
    sha256: null,
    size_bytes: null,
    mime_type: null,
    tenant_id: "ebatt",
    created_at: 1_700_000_000,
    ...overrides,
  };
}

describe("document-queries (EBATT-315 Sprint 5)", () => {
  it("case 1: battery-scoped duplicate (same battery_id + source_url) is IGNOREd", async () => {
    const db = new FakeD1();
    await insertDocumentIgnore(asDb(db), makeDoc({ id: "doc-1" })).run();
    await insertDocumentIgnore(asDb(db), makeDoc({ id: "doc-2" })).run(); // same (battery_id, source_url)
    const rows = await listDocumentsByBattery(asDb(db), 10);
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe("doc-1");
    expect(await getDocumentById(asDb(db), "doc-2")).toBeNull(); // second insert ignored
  });

  it("case 2: manufacturer-level duplicate (battery_id NULL, same mfr + source_url) is IGNOREd", async () => {
    const db = new FakeD1();
    await insertDocumentIgnore(
      asDb(db),
      makeDoc({ id: "mfr-doc-1", battery_id: null, manufacturer_id: 7 }),
    ).run();
    await insertDocumentIgnore(
      asDb(db),
      makeDoc({ id: "mfr-doc-2", battery_id: null, manufacturer_id: 7 }),
    ).run(); // same (manufacturer_id, source_url), both battery_id NULL
    expect(db.documents.length).toBe(1);
    expect(await getDocumentById(asDb(db), "mfr-doc-1")).not.toBeNull();
    expect(await getDocumentById(asDb(db), "mfr-doc-2")).toBeNull();
  });

  it("case 3: dedup is scoped — same source_url on DIFFERENT battery_id keeps BOTH rows", async () => {
    const db = new FakeD1();
    await insertDocumentIgnore(asDb(db), makeDoc({ id: "doc-a", battery_id: 10 })).run();
    await insertDocumentIgnore(asDb(db), makeDoc({ id: "doc-b", battery_id: 20 })).run(); // same source_url, diff battery
    expect(db.documents.length).toBe(2);
    expect((await listDocumentsByBattery(asDb(db), 10)).map((r) => r.id)).toEqual(["doc-a"]);
    expect((await listDocumentsByBattery(asDb(db), 20)).map((r) => r.id)).toEqual(["doc-b"]);
  });

  it("case 4: getDocumentById round-trips; a manufacturer-level doc is not listed by battery", async () => {
    const db = new FakeD1();
    await insertDocumentIgnore(
      asDb(db),
      makeDoc({ id: "batt-doc", battery_id: 10 }),
    ).run();
    await insertDocumentIgnore(
      asDb(db),
      makeDoc({
        id: "mfr-doc",
        battery_id: null,
        source_url: "https://example.com/mfr.pdf",
      }),
    ).run();
    const fetched = await getDocumentById(asDb(db), "batt-doc");
    expect(fetched?.id).toBe("batt-doc");
    const listed = await listDocumentsByBattery(asDb(db), 10);
    expect(listed.map((r) => r.id)).toEqual(["batt-doc"]); // mfr-level (battery_id NULL) excluded
  });
});
