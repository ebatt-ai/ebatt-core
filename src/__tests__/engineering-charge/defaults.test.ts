/**
 * EBATT-901 Sprint 3: the vendor's optional site default (spec §4.3/§5 sprint 3 tests 1–6, with
 * A3 binding). Real in-memory SQLite built from the whole migration 0126 over stub parents; the
 * adapter reports `meta.changes` so the upsert's zero-change split is asserted (T5). A3 is
 * checked explicitly: a switched-off site, an unbranded site and tenant `ebatt` all resolve null.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { extractStringLiterals } from "../../../scripts/lib/sql-string-literals";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  readChargeDefaults,
  resolveVendorSite,
  saveChargeDefaults,
} from "@/lib/engineering-charge/defaults";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: { changes?: number } };

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** A D1Database-shaped adapter whose `run()` reports engine change counts (T5). */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const stmt = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const statement: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: stmt.all(...args), success: true, meta: {} }),
      first: async () => stmt.all(...args)[0] ?? null,
      run: async () => {
        const info = stmt.run(...args);
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

const migrationsDir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(migrationsDir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(migrationsDir, files[0]), "utf-8");
};

const chargeSql = migration("engineering-charges");
const STUB_PARENTS = [
  "CREATE TABLE quote_requests (id TEXT PRIMARY KEY, buyer_name TEXT, buyer_company TEXT)",
  "CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT, owner_org_id TEXT, product_name TEXT, site_settings TEXT)",
  "CREATE TABLE organisations (id TEXT PRIMARY KEY)",
  "CREATE TABLE users (id TEXT PRIMARY KEY)",
  "CREATE TABLE quotes (id TEXT PRIMARY KEY)",
];

const ON = '{"engineeringCharge":true}';
const OFF = '{"engineeringCharge":false}';
const NOW = new Date("2026-12-05T06:00:00.000Z");
const LATER = new Date(NOW.getTime() + 60_000);

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const sqlVal = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : lit(value);

interface TenantSeed {
  id: string;
  ownerOrgId: string;
  displayName?: string | null;
  productName?: string | null;
  settings?: string | null;
}

let db: SqliteDb;
let d1: D1Database;

const rows = (query: string): Row[] => db.prepare(query).all();

function seedTenant(seed: TenantSeed): void {
  const displayName = seed.displayName === undefined ? seed.id : seed.displayName;
  const productName = seed.productName === undefined ? seed.id : seed.productName;
  const settings = seed.settings === undefined ? ON : seed.settings;
  db.exec(`INSERT INTO tenants (id, display_name, owner_org_id, product_name, site_settings)
    VALUES (${lit(seed.id)}, ${sqlVal(displayName)},
      ${lit(seed.ownerOrgId)}, ${sqlVal(productName)}, ${sqlVal(settings)})`);
}

function seedDefaults(siteId: string, vendorOrgId: string): void {
  db.exec(`INSERT INTO engineering_charge_defaults
    (site_id, vendor_org_id, amount_minor, currency, vendor_terms, updated_by, updated_at)
    VALUES (${lit(siteId)}, ${lit(vendorOrgId)}, 432100, 'AUD', 'Net 30', 'user_v', ${lit(NOW.toISOString())})`);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of STUB_PARENTS) db.exec(statement);
  db.exec(chargeSql);
  db.exec(`
    INSERT INTO organisations (id) VALUES ('org_v'), ('org_other'), ('org_solo'), ('org_none');
    INSERT INTO users (id) VALUES ('user_v');
  `);
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

describe("resolveVendorSite — explicit site id", () => {
  it("1: returns an owned switched-on site, falls back to the id and rejects a foreign owner or unknown id", async () => {
    seedTenant({ id: "site_on", ownerOrgId: "org_v", displayName: "RA Site", productName: "RA Site" });
    seedTenant({ id: "site_noname", ownerOrgId: "org_v", displayName: null, productName: "No Name" });
    seedTenant({ id: "site_other", ownerOrgId: "org_other", displayName: "Other" });

    expect(await resolveVendorSite(d1, "org_v", "site_on"))
      .toEqual({ id: "site_on", displayName: "RA Site" });
    expect(await resolveVendorSite(d1, "org_v", "site_noname"))
      .toEqual({ id: "site_noname", displayName: "site_noname" });
    expect(await resolveVendorSite(d1, "org_v", "site_other")).toBeNull();
    expect(await resolveVendorSite(d1, "org_v", "nope")).toBeNull();
  });
});

describe("resolveVendorSite — no site id resolves exactly one switched-on owned site", () => {
  it("2a: one switched-on site resolves", async () => {
    seedTenant({ id: "site_solo", ownerOrgId: "org_solo" });
    expect(await resolveVendorSite(d1, "org_solo")).toEqual({ id: "site_solo", displayName: "site_solo" });
  });

  it("2b: an organisation with no tenant resolves null", async () => {
    expect(await resolveVendorSite(d1, "org_none")).toBeNull();
  });

  it("2c: filters to the switched-on site before requiring exactly one", async () => {
    seedTenant({ id: "site_on", ownerOrgId: "org_v" });
    seedTenant({ id: "site_off", ownerOrgId: "org_v", settings: null });
    expect(await resolveVendorSite(d1, "org_v")).toEqual({ id: "site_on", displayName: "site_on" });
  });

  it("2d: two switched-on sites are ambiguous", async () => {
    seedTenant({ id: "site_on", ownerOrgId: "org_v" });
    seedTenant({ id: "site_on_2", ownerOrgId: "org_v" });
    expect(await resolveVendorSite(d1, "org_v")).toBeNull();
  });

  it("2e: only a switched-off site resolves null", async () => {
    seedTenant({ id: "site_off", ownerOrgId: "org_v", settings: OFF });
    expect(await resolveVendorSite(d1, "org_v")).toBeNull();
  });
});

describe("resolveVendorSite — A3", () => {
  it("3: a switched-off site, an unbranded site and tenant ebatt all resolve null", async () => {
    seedTenant({ id: "site_off", ownerOrgId: "org_v", productName: "RA Site Off", settings: null });
    seedTenant({ id: "site_unbranded", ownerOrgId: "org_v", productName: null });
    seedTenant({ id: "ebatt", ownerOrgId: "org_v", productName: "eBatt" });

    expect(await resolveVendorSite(d1, "org_v", "site_off")).toBeNull();
    expect(await resolveVendorSite(d1, "org_v", "site_unbranded")).toBeNull();
    expect(await resolveVendorSite(d1, "org_v", "ebatt")).toBeNull();
  });
});

describe("readChargeDefaults", () => {
  it("4: returns null with no row and maps every column, never the writer's id", async () => {
    seedTenant({ id: "site_on", ownerOrgId: "org_v" });
    expect(await readChargeDefaults(d1, "site_on", "org_v")).toBeNull();

    seedDefaults("site_on", "org_v");
    const view = await readChargeDefaults(d1, "site_on", "org_v");
    expect(view).toEqual({
      siteId: "site_on",
      amountMinor: 432100,
      currency: "AUD",
      vendorTerms: "Net 30",
      updatedAt: NOW.toISOString(),
    });
    expect(Object.keys(view ?? {})).not.toContain("updatedBy");
    expect(await readChargeDefaults(d1, "site_on", "org_other")).toBeNull();
  });
});

describe("saveChargeDefaults", () => {
  it("5: inserts one row and a second save updates the same row", async () => {
    seedTenant({ id: "site_on", ownerOrgId: "org_v" });
    const first = await saveChargeDefaults(d1, {
      siteId: "site_on", vendorOrgId: "org_v", amountMinor: 123456, currency: "AUD",
      vendorTerms: "Firm", updatedBy: "user_v",
    }, NOW);
    expect(first).toEqual({
      ok: true,
      defaults: {
        siteId: "site_on", amountMinor: 123456, currency: "AUD", vendorTerms: "Firm",
        updatedAt: NOW.toISOString(),
      },
    });

    const second = await saveChargeDefaults(d1, {
      siteId: "site_on", vendorOrgId: "org_v", amountMinor: null, currency: null,
      vendorTerms: null, updatedBy: "user_v",
    }, LATER);
    expect(second.ok).toBe(true);
    expect(rows("SELECT * FROM engineering_charge_defaults")).toHaveLength(1);
    expect(await readChargeDefaults(d1, "site_on", "org_v")).toEqual({
      siteId: "site_on", amountMinor: null, currency: null, vendorTerms: null,
      updatedAt: LATER.toISOString(),
    });
  });

  it("6: refuses to overwrite a row owned by another organisation", async () => {
    seedTenant({ id: "site_on", ownerOrgId: "org_v" });
    seedDefaults("site_on", "org_other");
    const before = rows("SELECT * FROM engineering_charge_defaults")[0];

    const result = await saveChargeDefaults(d1, {
      siteId: "site_on", vendorOrgId: "org_v", amountMinor: 999, currency: "AUD",
      vendorTerms: "Mine", updatedBy: "user_v",
    }, LATER);
    expect(result).toEqual({ ok: false, reason: "not_found" });
    expect(rows("SELECT * FROM engineering_charge_defaults")[0]).toEqual(before);
  });
});

describe("defaults SQL literals", () => {
  it("7: every defaults literal names site_id; reads/upserts also name vendor_org_id; tenant lookups name owner_org_id", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/defaults.ts"), "utf-8",
    );
    const { literals, unterminatedTemplateLine } = extractStringLiterals(source);
    expect(unterminatedTemplateLine).toBeNull();

    const defaultsLiterals = literals.filter(({ text }) => text.includes("engineering_charge_defaults"));
    expect(defaultsLiterals.length).toBeGreaterThan(0);
    for (const { text, line } of defaultsLiterals) {
      expect(text, `line ${line} names no site_id`).toContain("site_id");
      if (/^\s*(SELECT|INSERT)/.test(text)) {
        expect(text, `line ${line} names no vendor_org_id`).toContain("vendor_org_id");
      }
    }

    const tenantLiterals = literals.filter(({ text }) => /\bFROM\s+tenants\b/.test(text));
    expect(tenantLiterals.length).toBeGreaterThan(0);
    for (const { text, line } of tenantLiterals) {
      expect(text, `line ${line} names no owner_org_id`).toContain("owner_org_id");
    }
  });
});
