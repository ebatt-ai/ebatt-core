/**
 * EBATT-688 (MT-P2-S2) Sprint 2: the power_components visibility resolver against a real engine
 * (SPEC §5 Sprint 2 cases 1–9; ADR-026 rule as ADR-046 decision 4's compatibility mapping).
 *
 * Real SQLite (`node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a recorder: the overlay
 * terms are correlated EXISTS subqueries over `products`, so only a real engine proves them.
 * `createRegistryDb()` builds the parents and the 0097 tables; this test adds the 0063/0090
 * dc_systems shape the registry block reads, five components, one cabinet and the 0098 table.
 *
 * The expectation for case 1 is a hard-coded copy of the three pre-migration ADR-026 clauses
 * (src/lib/components/queries.ts:26-28 at `f80290a83`), never the resolver's own output, so a
 * change to the resolver cannot also change what the equivalence test expects.
 *
 * Proves: with zero overlay rows the site view equals the owner view for every scope and tenant;
 * hide removes a row; enable widens only `tenant_only` and only for a publicly visible product;
 * hidden beats enabled; a NULL owner matches no row; a product-less component follows the scope
 * rule; stored-only flags change nothing; a non-power_components overlay changes no component read.
 * Does NOT prove: production state (the table is empty until operator SQL writes rows, SPEC S-8).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOG_SCOPES, type CatalogScope } from "@/lib/api/tenant";
import { componentVisibility, type ComponentView } from "@/lib/components/visibility";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createRegistryDb, REGISTRY_BLOCK } from "../products/sqlite-harness";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** The `CREATE TABLE …` block starting at `marker`, through its `);` / `) STRICT;` terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

/** createRegistryDb() builds every parent the 0097 block reads except dc_systems (0098 test). */
const DC_SYSTEMS_DDL = extractDdl("0063_dc-systems-catalog.sql", "CREATE TABLE dc_systems (");
const DC_SYSTEMS_PUBLISHER = read("0090_dc-systems-publisher-owned.sql");
const ORG_OVERLAYS_DDL = read("0098_org-overlays.sql");

const TENANTS = ["ebatt", "kereru", "ethospower"] as const;
/** Case 1 runs every scope × tenant pair (9 combinations) as its own test. */
const COMBINATIONS: [CatalogScope, string][] = CATALOG_SCOPES.flatMap((scope) =>
  TENANTS.map((tenant): [CatalogScope, string] => [scope, tenant]),
);
const MANUFACTURER = "Eltek";

/** Distinct model_number per row: 0079 has UNIQUE(manufacturer_id, model_number, tenant_id). */
const COMPONENTS = [
  { id: "g1", type: "rectifier_module", tenant: "NULL", model: "ra688-g1" },
  { id: "g2", type: "subrack", tenant: "NULL", model: "ra688-g2" },
  { id: "pb1", type: "rectifier_module", tenant: "'kereru'", model: "ra688-pb1" },
  { id: "et1", type: "rectifier_module", tenant: "'ethospower'", model: "ra688-et1" },
] as const;
const NP1 = { id: "np1", type: "rectifier_module", tenant: "NULL", model: "ra688-np1" } as const;
/** The id of the pc fixture `g1`, so `prd_cab_g1`'s spec_id matches a pc.id and case 9 fails if
 *  the overlay's `p.spec_table = 'power_components'` term is removed (reviewer LOW, attempt 2). */
const CABINET = "g1";

/**
 * The three pre-migration clauses, copied verbatim from `src/lib/components/queries.ts:26-28` at
 * `f80290a83`. The test's own expectation, deliberately not imported from the resolver.
 */
const PRE_MIGRATION: Record<CatalogScope, (tenantId: string) => { where: string; binds: string[] }> = {
  global: () => ({ where: "pc.tenant_id IS NULL", binds: [] }),
  tenant_only: (tenantId) => ({ where: "pc.tenant_id = ?", binds: [tenantId] }),
  tenant_plus_global: (tenantId) => ({ where: "(pc.tenant_id IS NULL OR pc.tenant_id = ?)", binds: [tenantId] }),
};

let db: SqliteDb;
let d1: D1Database;

const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const count = (query: string): number => Number(rows(query)[0]?.n);

function componentSql(component: { id: string; type: string; tenant: string; model: string }): string {
  return `INSERT INTO power_components (id, component_type, sector, tenant_id, manufacturer_id,
      model_number, name, source_citation, review_status, data_vintage)
    VALUES ('${component.id}', '${component.type}', 'dc_power', ${component.tenant},
      (SELECT id FROM manufacturers WHERE name = '${MANUFACTURER}'), '${component.model}',
      'RA-688 ${component.id}', 'RA-688 fixture', 'unreviewed', 'public-2026-10');`;
}

/** createRegistryDb() seeds ebatt and kereru only; ethospower is the NULL-owner tenant (0004:27-28). */
function seedEthospower(): void {
  db.exec(`INSERT OR IGNORE INTO tenants
      (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
       stripe_product_prefix, source_site)
    VALUES ('ethospower', 'ethosPower', 'ethospower.ai', 'ethosPower.ai',
      'ethosPower.ai <reports@ethospower.ai>', 'support@ethospower.ai', 'https://ethospower.ai',
      'ethospower.ai', 'ethosPower.ai', 'ethospower.ai');`);
}

/** Case 9 fixture: the cabinet must exist before the single registry replay (Amendment 1). */
function seedCabinet(): void {
  db.exec(`INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm)
    VALUES ('${CABINET}', 'RA-688 cabinet', 'rack_mount', 600, 800, 600);`);
}

function insertOverlay(
  org: string,
  product: string,
  flags: { enabled?: number; recommended?: number; default_for_category?: number; hidden?: number },
): void {
  db.exec(`INSERT INTO org_overlays (org_id, product_id, enabled, recommended, default_for_category, hidden)
    VALUES ('${org}', '${product}', ${flags.enabled ?? 0}, ${flags.recommended ?? 0},
      ${flags.default_for_category ?? 0}, ${flags.hidden ?? 0});`);
}

/** Component ids a scope/view returns, through the real D1 adapter with the resolver's binds. */
async function ids(tenantId: string, scope: CatalogScope, view: ComponentView): Promise<string[]> {
  const { where, binds } = componentVisibility(tenantId, scope, view);
  const { results } = await d1
    .prepare(`SELECT pc.id FROM power_components pc WHERE ${where} AND pc.sector = 'dc_power' ORDER BY pc.id`)
    .bind(...binds)
    .all<{ id: string }>();
  return (results ?? []).map((row) => row.id);
}

/** The pre-migration rule, run with this test's own literals (never the resolver's binds). */
function preMigrationIds(tenantId: string, scope: CatalogScope): string[] {
  const clause = PRE_MIGRATION[scope](tenantId);
  const placeholders = clause.binds.length;
  const stmt = db.prepare(
    `SELECT pc.id FROM power_components pc WHERE ${clause.where} AND pc.sector = 'dc_power' ORDER BY pc.id`,
  ) as unknown as { all: (...values: unknown[]) => Row[] };
  const found = placeholders === 0 ? stmt.all() : stmt.all(...clause.binds);
  return found.map((row) => String(row.id));
}

beforeEach(() => {
  const created = createRegistryDb();
  db = created.db;
  d1 = created.d1;
  db.exec(DC_SYSTEMS_DDL);
  db.exec(DC_SYSTEMS_PUBLISHER);
  seedEthospower();
  db.exec(`INSERT OR IGNORE INTO manufacturers (name, vendor_type) VALUES ('${MANUFACTURER}', 'dc_system');`);
  for (const component of COMPONENTS) db.exec(componentSql(component));
  seedCabinet();
  db.exec(REGISTRY_BLOCK);
  // Case 7: a component added after the single replay has no product row.
  db.exec(componentSql(NP1));
  db.exec(ORG_OVERLAYS_DDL);
});

afterEach(() => {
  db.close();
});

describe("component visibility fixture (EBATT-688)", () => {
  it("should register a product for each seeded component and none for np1", () => {
    for (const id of ["g1", "g2", "pb1", "et1"]) {
      expect(count(`SELECT COUNT(*) AS n FROM products WHERE id = 'prd_pc_${id}'`), id).toBe(1);
    }
    expect(count(`SELECT COUNT(*) AS n FROM products WHERE id = 'prd_cab_${CABINET}'`)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM products WHERE spec_id = 'np1'")).toBe(0);
    expect(rows("SELECT id, owner_org_id FROM tenants ORDER BY id")).toEqual([
      { id: "ebatt", owner_org_id: "org_ebatt" },
      { id: "ethospower", owner_org_id: null },
      { id: "kereru", owner_org_id: "org_kereru" },
    ]);
    expect(count("SELECT COUNT(*) AS n FROM org_overlays")).toBe(0);
  });
});

describe("componentVisibility (EBATT-688 Sprint 2)", () => {
  // Case 1: empty overlays = the pre-migration rule for every scope and tenant.
  it.each(COMBINATIONS)("keeps the site and owner views equal to the pre-migration rule under %s for %s", async (scope, tenant) => {
    const expected = preMigrationIds(tenant, scope);
    expect(await ids(tenant, scope, "owner"), `${tenant} owner`).toEqual(expected);
    expect(await ids(tenant, scope, "site"), `${tenant} site`).toEqual(expected);
  });

  // Case 2: the site owner hides g1; another site and both owner views keep it.
  it("omits a hidden component from the hiding site's view only (case 2)", async () => {
    insertOverlay("org_kereru", "prd_pc_g1", { hidden: 1 });

    expect(await ids("kereru", "global", "site")).toEqual(["g2", "np1"]);
    expect(await ids("kereru", "tenant_plus_global", "site")).toEqual(["g2", "np1", "pb1"]);
    expect(await ids("ebatt", "global", "site")).toEqual(["g1", "g2", "np1"]);
    expect(await ids("kereru", "global", "owner")).toEqual(["g1", "g2", "np1"]);
    expect(await ids("kereru", "tenant_plus_global", "owner")).toEqual(["g1", "g2", "np1", "pb1"]);
  });

  // Case 3: tenant_only is the one scope where enable adds a row.
  it("adds an enabled global component under tenant_only (case 3)", async () => {
    expect(await ids("kereru", "tenant_only", "site")).toEqual(["pb1"]);

    insertOverlay("org_kereru", "prd_pc_g2", { enabled: 1 });
    expect(await ids("kereru", "tenant_only", "site")).toEqual(["g2", "pb1"]);
    expect(await ids("kereru", "tenant_only", "owner")).toEqual(["pb1"]);
  });

  // Case 4: an org cannot enable another org's private product.
  it("never widens visibility to an org_private product another org enabled (case 4)", async () => {
    expect(
      rows("SELECT visibility, owner_org_id FROM products WHERE id = 'prd_pc_pb1'"),
    ).toEqual([{ visibility: "org_private", owner_org_id: "org_kereru" }]);
    insertOverlay("org_ebatt", "prd_pc_pb1", { enabled: 1 });

    for (const scope of CATALOG_SCOPES) {
      expect(await ids("ebatt", scope, "site"), scope).not.toContain("pb1");
    }
  });

  // Case 5: hidden wins over enabled in the same row.
  it("keeps a row that is both enabled and hidden absent (case 5)", async () => {
    insertOverlay("org_kereru", "prd_pc_g2", { enabled: 1, hidden: 1 });

    for (const scope of CATALOG_SCOPES) {
      expect(await ids("kereru", scope, "site"), scope).not.toContain("g2");
    }
  });

  // Case 6: ethospower's owner_org_id is NULL, so no overlay row can apply to it.
  it("leaves a tenant with no owner org on its scope rule (case 6)", async () => {
    insertOverlay("org_ebatt", "prd_pc_g1", { hidden: 1 });
    insertOverlay("org_kereru", "prd_pc_g1", { hidden: 1 });

    for (const scope of CATALOG_SCOPES) {
      expect(await ids("ethospower", scope, "site"), scope).toEqual(
        await ids("ethospower", scope, "owner"),
      );
    }
    expect(await ids("ethospower", "global", "site")).toEqual(["g1", "g2", "np1"]);
  });

  // Case 7: no product row means no overlay can reach the component.
  it("follows the scope rule for a component with no product row (case 7)", async () => {
    insertOverlay("org_kereru", "prd_pc_g1", { hidden: 1 });

    expect(await ids("kereru", "global", "site")).toContain("np1");
    expect(await ids("kereru", "tenant_plus_global", "site")).toContain("np1");
    expect(await ids("kereru", "tenant_only", "site")).not.toContain("np1");
  });

  // Case 8: recommended and default_for_category are stored only in EBATT-688 (S-6).
  it("changes nothing for the stored-only flags (case 8)", async () => {
    insertOverlay("org_kereru", "prd_pc_g1", { recommended: 1, default_for_category: 1 });

    for (const scope of CATALOG_SCOPES) {
      expect(await ids("kereru", scope, "site"), scope).toEqual(
        await ids("kereru", scope, "owner"),
      );
    }
  });

  // Case 9: the overlay joins p.spec_table = 'power_components', so a cabinet product is inert.
  it("ignores an overlay on a non-power_components product (case 9)", async () => {
    insertOverlay("org_kereru", `prd_cab_${CABINET}`, { hidden: 1 });

    for (const tenant of TENANTS) {
      for (const scope of CATALOG_SCOPES) {
        expect(await ids(tenant, scope, "site"), `${tenant} ${scope}`).toEqual(
          await ids(tenant, scope, "owner"),
        );
      }
    }
  });
});
