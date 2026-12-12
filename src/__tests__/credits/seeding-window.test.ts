/**
 * OD-14 seeding window (EBATT-677 Sprint 4, spec §4.5 / plan Phase 4.2 cases 1–10).
 *
 * Every date is explicit; no case reads the real clock and none uses fake
 * timers. Case 8 runs the COUNT against real SQLite through a reduced adapter
 * adapted from publisher-console-queries-sqlite.test.ts (it exposes `first()`
 * instead of `all()`, the only D1 method the count calls); the other count cases
 * use a stub so the boundary and D1-shape behaviour are pinned independently.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { CREDIT_COSTS } from "@/lib/credits/types";
import { SEEDING_VALUES } from "@/lib/credits/seeding-config";
import {
  ACTIVE_PUBLISHERS_SQL,
  SEEDING_WINDOW,
  countActivePublishers,
  formatSeedingEndsOn,
  isSeedingDateOpen,
  isSeedingWindowOpen,
  starterGrantAmount,
} from "@/lib/credits/seeding-window";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (value === undefined ? null : value));

/** Minimal Read adapter: `.prepare().bind().first()` only, served by node:sqlite `all()[0]`. */
function sqliteAdapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
    };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      first: async () => widened.all(...args)[0] ?? null,
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

interface StubOptions {
  row?: unknown;
  error?: Error;
  onPrepare?: (sql: string) => void;
  onBind?: (values: unknown[]) => void;
}

/** Minimal D1 stub exposing the `.prepare().bind().first()` path the count uses. */
function stubDatabase(options: StubOptions = {}): D1Database {
  const { row = null, error, onPrepare, onBind } = options;
  return {
    prepare: (query: string) => {
      onPrepare?.(query);
      const statement = {
        bind: (...values: unknown[]) => {
          onBind?.(values);
          return statement;
        },
        first: async () => {
          if (error) {
            throw error;
          }
          return row;
        },
      };
      return statement;
    },
  } as unknown as D1Database;
}

interface ConfigShape {
  $defs: {
    seeding: {
      additionalProperties: boolean;
      properties: Record<string, { default: unknown }>;
    };
  };
}

describe("seeding window config", () => {
  it("(1) reads the three values from schema/config.json", () => {
    expect(SEEDING_WINDOW).toEqual({
      endsOn: "2027-03-31",
      maxActivePublishers: 50,
      inWindowStarterGrant: 10,
    });
    // Sprint 5 R1: the shipped constants mirror the schema (the module no longer
    // imports the 158 KB document; this assertion is the parity test).
    expect(SEEDING_VALUES).toEqual(SEEDING_WINDOW);

    const raw = JSON.parse(
      readFileSync(join(process.cwd(), "schema/config.json"), "utf-8"),
    ) as ConfigShape;
    expect(raw.$defs.seeding.additionalProperties).toBe(false);
    expect(Object.keys(raw.$defs.seeding.properties).sort()).toEqual([
      "endsOn",
      "inWindowStarterGrant",
      "maxActivePublishers",
    ]);
    expect(raw.$defs.seeding.properties.endsOn.default).toBe(SEEDING_WINDOW.endsOn);
    expect(raw.$defs.seeding.properties.maxActivePublishers.default).toBe(
      SEEDING_WINDOW.maxActivePublishers,
    );
    expect(raw.$defs.seeding.properties.inWindowStarterGrant.default).toBe(
      SEEDING_WINDOW.inWindowStarterGrant,
    );
  });
});

describe("date boundary", () => {
  it("(2) is open through the last UTC millisecond of endsOn and closed the next day", () => {
    const lastMoment = new Date("2027-03-31T23:59:59.999Z");
    expect(isSeedingDateOpen(lastMoment)).toBe(true);
    expect(isSeedingWindowOpen(lastMoment, 0)).toBe(true);
    expect(starterGrantAmount(lastMoment, 0)).toBe(10);

    const firstClosed = new Date("2027-04-01T00:00:00.000Z");
    expect(isSeedingDateOpen(firstClosed)).toBe(false);
    expect(isSeedingWindowOpen(firstClosed, 0)).toBe(false);
    expect(starterGrantAmount(firstClosed, 0)).toBe(3);

    // Pins the UTC day rather than a local-time comparison.
    const startOfLastDay = new Date("2027-03-31T00:00:00.000Z");
    expect(isSeedingDateOpen(startOfLastDay)).toBe(true);
    expect(starterGrantAmount(startOfLastDay, 0)).toBe(10);
  });
});

describe("active-publisher boundary", () => {
  const openDay = new Date("2026-12-01T00:00:00.000Z");

  it("(3) 49 publishers is open, 50 and 51 are closed", () => {
    expect(isSeedingWindowOpen(openDay, 49)).toBe(true);
    expect(starterGrantAmount(openDay, 49)).toBe(10);

    expect(isSeedingWindowOpen(openDay, 50)).toBe(false);
    expect(starterGrantAmount(openDay, 50)).toBe(3);

    expect(isSeedingWindowOpen(openDay, 51)).toBe(false);
    expect(starterGrantAmount(openDay, 51)).toBe(3);
  });

  it("(4) has no latch: 50 then 49 with the same now re-opens the window", () => {
    const now = new Date("2026-12-01T00:00:00.000Z");
    expect(starterGrantAmount(now, 50)).toBe(3);
    expect(starterGrantAmount(now, 49)).toBe(10);
    expect(starterGrantAmount(now, 50)).toBe(3);
  });
});

describe("outside the date", () => {
  it("(5) grants CREDIT_COSTS.vendor_lead_starter_grant regardless of the count", () => {
    const after = new Date("2027-04-01T00:00:00.000Z");
    expect(starterGrantAmount(after, 0)).toBe(CREDIT_COSTS.vendor_lead_starter_grant);
  });
});

describe("injected window", () => {
  it("(6) honours an explicit window instead of the config", () => {
    const window = { endsOn: "2026-01-01", maxActivePublishers: 5, inWindowStarterGrant: 7 };
    expect(starterGrantAmount(new Date("2025-12-31T00:00:00.000Z"), 0, window)).toBe(7);
    expect(starterGrantAmount(new Date("2026-01-02T00:00:00.000Z"), 0, window)).toBe(3);
  });
});

describe("formatSeedingEndsOn", () => {
  it("(7) formats without zero padding or locale dependence and rejects invalid input", () => {
    expect(formatSeedingEndsOn("2027-03-31")).toBe("31 March 2027");
    expect(formatSeedingEndsOn("2026-01-05")).toBe("5 January 2026");
    expect(formatSeedingEndsOn()).toBe("31 March 2027");
    expect(() => formatSeedingEndsOn("2027-13-01")).toThrow();
    expect(() => formatSeedingEndsOn("2027-3-31")).toThrow();
  });
});

describe("countActivePublishers on real SQLite", () => {
  let db: SqliteDb;
  let d1: D1Database;

  beforeEach(() => {
    db = openSqlite(":memory:");
    d1 = sqliteAdapter(db);
    // The Sprint 2 harness omits `status`; this case needs it for A2.
    db.exec(
      "CREATE TABLE organisations (id TEXT PRIMARY KEY, slug TEXT, kind TEXT, name TEXT, status TEXT NOT NULL DEFAULT 'active');",
    );
    db.exec("CREATE TABLE manufacturers (id INTEGER PRIMARY KEY, name TEXT UNIQUE, vendor_type TEXT);");
    db.exec(read("0063_dc-systems-catalog.sql"));
    db.exec(read("0090_dc-systems-publisher-owned.sql"));
    db.exec(`INSERT INTO organisations (id, slug, kind, name, status) VALUES
      ('org_a', 'a', 'business', 'Org A', 'active'),
      ('org_b', 'b', 'business', 'Org B', 'active'),
      ('org_c', 'c', 'business', 'Org C', 'active'),
      ('org_d', 'd', 'business', 'Org D', 'active'),
      ('org_e', 'e', 'business', 'Org E', 'active'),
      ('org_s', 's', 'business', 'Suspended Co', 'suspended'),
      ('org_ebatt', 'ebatt', 'operator', 'eBatt.ai', 'active');`);
  });

  afterEach(() => {
    db.close();
  });

  interface InsertOptions {
    id: number;
    org: string;
    code: string | null;
    status?: string;
    version?: number;
    voltage?: number;
  }

  /** One full dc_systems row (column shape copied from the Sprint 2 harness). */
  function insertRow(opts: InsertOptions): void {
    const status = opts.status ?? "published";
    const version = opts.version ?? 1;
    const voltage = opts.voltage ?? 48;
    const publishedAt = status === "published" ? "'2026-01-01T00:00:00Z'" : "NULL";
    db.exec(`
      INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
        charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
        charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
        battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
        charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
        country_of_origin, origin_lat_lng, total_price, currency_type, data_vintage,
        publisher_org_id, system_code, version, status, published_at)
      VALUES (${opts.id}, ${voltage}, 100, 200, 2100, 800, 800, 'C', 2100, 1200, 800, 'B', 3, 3,
        32, 'Vendor', 'New Zealand', '1.342051, 103.942513', 1000, 'AUD', '2026',
        '${opts.org}', ${opts.code === null ? "NULL" : `'${opts.code}'`},
        ${version}, '${status}', ${publishedAt});
    `);
  }

  it("(8) counts active publishers with published rows and excludes suspended and custodian orgs", async () => {
    insertRow({ id: 1, org: "org_a", code: "A-1" });
    insertRow({ id: 2, org: "org_a", code: "A-2" });
    insertRow({ id: 3, org: "org_b", code: "B-1" });
    insertRow({ id: 4, org: "org_c", code: "C-1", status: "pending_review" });
    insertRow({ id: 5, org: "org_d", code: "D-1", status: "withdrawn" });
    insertRow({ id: 6, org: "org_e", code: "E-1", status: "superseded" });
    insertRow({ id: 7, org: "org_s", code: "S-1" });
    insertRow({ id: 8, org: "org_ebatt", code: null });
    insertRow({ id: 9, org: "org_ebatt", code: null });

    await expect(countActivePublishers(d1)).resolves.toBe(2);
  });
});

describe("countActivePublishers with a D1 stub", () => {
  it("(9) maps count values, binds only org_ebatt and propagates errors", async () => {
    await expect(countActivePublishers(stubDatabase({ row: null }))).resolves.toBe(0);

    const numericString = await countActivePublishers(stubDatabase({ row: { count: "3" } }));
    expect(numericString).toBe(3);
    expect(typeof numericString).toBe("number");

    let prepared = "";
    let bound: unknown[] = [];
    await countActivePublishers(
      stubDatabase({
        row: { count: 0 },
        onPrepare: (sql) => {
          prepared = sql;
        },
        onBind: (values) => {
          bound = values;
        },
      }),
    );
    expect(prepared).toBe(ACTIVE_PUBLISHERS_SQL);
    expect(bound).toEqual(["org_ebatt"]);

    await expect(
      countActivePublishers(stubDatabase({ error: new Error("D1 unavailable") })),
    ).rejects.toThrow("D1 unavailable");
  });
});

describe("SQL shape", () => {
  it("(10) joins active organisations, filters published rows, binds one value, never reads users", () => {
    expect(ACTIVE_PUBLISHERS_SQL).toContain("JOIN organisations");
    expect(ACTIVE_PUBLISHERS_SQL).toContain("o.status = 'active'");
    expect(ACTIVE_PUBLISHERS_SQL).toContain("d.status = 'published'");
    expect((ACTIVE_PUBLISHERS_SQL.match(/\?/g) ?? []).length).toBe(1);
    expect(ACTIVE_PUBLISHERS_SQL).not.toMatch(/\busers\b/);
  });
});
