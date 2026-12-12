/**
 * EBATT-585 Sprint 4: scope-aware power_components visibility (spec §5 Sprint 4
 * cases 1-6, §4.7). D1 is a plain recorder (component-queries.test.ts shape): it
 * proves the SQL text and bind order, not D1 execution. §8.A RA-PW-g–i run the
 * SQL against a Workers preview.
 */
import { describe, expect, it } from "vitest";
import { CATALOG_SCOPES, type CatalogScope } from "@/lib/api/tenant";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  getComponentById, getComponentsByIds, listComponents, MAX_IDS_PER_LOOKUP,
} from "@/lib/components/queries";

interface Recorded { sql: string; binds: unknown[] }

function recorderDb(): { db: D1Database; prepared: Recorded[] } {
  const prepared: Recorded[] = [];
  const prepare = (sql: string): object => {
    const record: Recorded = { sql, binds: [] };
    prepared.push(record);
    const stmt = {
      bind(...args: unknown[]) { record.binds = args; return stmt; },
      async all() { return { results: [], success: true, meta: {} }; },
      async first() { return null; },
    };
    return stmt;
  };
  return { db: { prepare } as unknown as D1Database, prepared };
}

const FILTER = { sector: "dc_power", reviewStatus: "all" } as const;
const TENANT_BINDS: Record<CatalogScope, string[]> = {
  global: [],
  tenant_only: ["kereru"],
  tenant_plus_global: ["kereru"],
};
const CLAUSES: Record<CatalogScope, string> = {
  global: "WHERE pc.tenant_id IS NULL AND",
  tenant_only: "WHERE pc.tenant_id = ? AND",
  tenant_plus_global: "WHERE (pc.tenant_id IS NULL OR pc.tenant_id = ?) AND",
};

async function listSql(scope?: CatalogScope): Promise<Recorded> {
  const { db, prepared } = recorderDb();
  await listComponents(db, "kereru", FILTER, scope);
  return prepared[0];
}

describe("catalog_scope visibility (queries.ts)", () => {
  it("should keep the pre-PW clause and binds when listComponents gets no scope", async () => {
    const recorded = await listSql();
    expect(recorded.sql).toContain("WHERE (pc.tenant_id IS NULL OR pc.tenant_id = ?) AND pc.sector = ?");
    expect(recorded.binds).toEqual(["kereru", "dc_power"]);
    expect(recorded.sql).toBe((await listSql("tenant_plus_global")).sql);
  });

  it("should select only the tenant's rows when the scope is tenant_only", async () => {
    const recorded = await listSql("tenant_only");
    expect(recorded.sql).toContain("WHERE pc.tenant_id = ? AND pc.sector = ?");
    expect(recorded.sql).not.toContain("IS NULL");
    expect(recorded.binds).toEqual(["kereru", "dc_power"]);
  });

  it("should select only global rows and bind no tenant when the scope is global", async () => {
    const recorded = await listSql("global");
    expect(recorded.sql).toContain("WHERE pc.tenant_id IS NULL AND pc.sector = ?");
    expect(recorded.sql).not.toContain("pc.tenant_id = ?");
    expect(recorded.binds).toEqual(["dc_power"]);
  });

  it.each(CATALOG_SCOPES)("should bind the scope binds then the ids when getComponentsByIds runs under %s", async (scope) => {
    const { db, prepared } = recorderDb();
    await getComponentsByIds(db, "kereru", ["a", "b"], scope);
    expect(prepared[0].sql).toContain(CLAUSES[scope]);
    expect(prepared[0].sql).toContain("pc.id IN (?, ?)");
    expect(prepared[0].binds).toEqual([...TENANT_BINDS[scope], "a", "b"]);
  });

  it.each(CATALOG_SCOPES)("should apply the same clause and bind order when getComponentById runs under %s", async (scope) => {
    const { db, prepared } = recorderDb();
    await getComponentById(db, "kereru", "row-id", scope);
    expect(prepared[0].sql).toContain(CLAUSES[scope]);
    expect(prepared[0].binds).toEqual([...TENANT_BINDS[scope], "row-id"]);
  });

  it.each(CATALOG_SCOPES)("should throw RangeError before any SQL when getComponentsByIds gets too many ids under %s", async (scope) => {
    const { db, prepared } = recorderDb();
    const ids = Array.from({ length: MAX_IDS_PER_LOOKUP + 1 }, (_, i) => `id-${i}`);
    await expect(getComponentsByIds(db, "t", ids, scope)).rejects.toBeInstanceOf(RangeError);
    expect(prepared).toHaveLength(0);
  });

  // EBATT-688 Sprint 2 case 10: the site view adds the owner overlay, the owner view does not.
  it("should add both overlay terms and five clause binds only in the site view (EBATT-688 case 10)", async () => {
    const { db, prepared } = recorderDb();
    await listComponents(db, "kereru", FILTER, "tenant_plus_global", "site");
    const site = prepared[0];

    expect(site.sql.match(/FROM org_overlays ov/g) ?? []).toHaveLength(2);
    expect(site.sql).toContain("AND NOT EXISTS");
    expect(site.binds).toEqual([
      "kereru", "kereru", "power_components", "cabinets", "kereru", "dc_power",
    ]);

    const { db: ownerDb, prepared: ownerPrepared } = recorderDb();
    await listComponents(ownerDb, "kereru", FILTER, "tenant_plus_global");
    const implicit = ownerPrepared[0];
    const { db: explicitDb, prepared: explicitPrepared } = recorderDb();
    await listComponents(explicitDb, "kereru", FILTER, "tenant_plus_global", "owner");
    const explicit = explicitPrepared[0];

    expect(implicit.sql).toBe(explicit.sql);
    expect(implicit.binds).toEqual(explicit.binds);
    expect(implicit.sql).not.toContain("org_overlays");
  });

  // EBATT-688 Sprint 2 case 11: 5 clause binds + 90 ids = 95, under D1's 100-parameter cap.
  it("should bind the five site-view binds before 90 ids (EBATT-688 case 11)", async () => {
    const { db, prepared } = recorderDb();
    const ids = Array.from({ length: MAX_IDS_PER_LOOKUP }, (_, i) => `id-${String(i).padStart(3, "0")}`);
    await getComponentsByIds(db, "kereru", ids, "tenant_plus_global", "site");

    const { binds, sql } = prepared[0];
    expect(binds).toHaveLength(MAX_IDS_PER_LOOKUP + 5);
    expect(binds.slice(0, 5)).toEqual([
      "kereru", "kereru", "power_components", "cabinets", "kereru",
    ]);
    expect(binds.slice(5)).toEqual(ids);
    expect(sql).toContain("pc.id IN (" + ids.map(() => "?").join(", ") + ")");
  });
});
