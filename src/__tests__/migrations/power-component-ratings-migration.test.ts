/**
 * EBATT-625 Sprint 2: migration 0084 (three nullable switching-device rating columns), the
 * omit-never-null read in rowToComponentInput, and the rating fields of componentCreateSchema,
 * including the DP1 leading-character rule (spec §5 Sprint 2, T1–T9).
 *
 * Structural only for the SQL: the suite has no real SQLite, so green here means the TEXT has the
 * right shape, NOT that D1 accepts it. NOT Runtime Acceptance: RA-625 runs on a preview in S4.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database } from "@/lib/cloudflare-types";
import { listComponents } from "@/lib/components/queries";
import { componentCreateSchema, MAX_TRIP_CHARACTERISTIC_LENGTH, REQUIRED_BY_CLASS } from "@/lib/components/schemas";
import {
  COMPONENT_RATING_COLUMNS, POWER_COMPONENT_COLUMNS, rowToComponentInput, type PowerComponentRow,
} from "@/lib/components/types";

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_power-component-ratings\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");

const RATINGS = ["breaking_capacity_ka", "poles", "trip_characteristic"] as const;
const NO_RATINGS = { breaking_capacity_ka: null, poles: null, trip_characteristic: null };

/** Copied from power-controllers-migration.test.ts (module-local there, not exported). */
const ROW = (overrides: Partial<PowerComponentRow> = {}): PowerComponentRow => ({
  ...Object.fromEntries(POWER_COMPONENT_COLUMNS.map((c) => [c, null])),
  id: "eltek-a", component_type: "rectifier_module", sector: "dc_power", manufacturer_id: 1,
  manufacturer_name: "Eltek", model_number: "M1", name: "N", source_citation: "c",
  review_status: "unreviewed", data_vintage: "v", created_at: 0, ...overrides,
}) as PowerComponentRow;

/** The recorder shape of component-queries.test.ts: all() returns `rows`, whatever the SQL. */
function stubDb(rows: PowerComponentRow[]): D1Database {
  interface Stmt { bind(): Stmt; all(): Promise<{ results: PowerComponentRow[]; success: boolean; meta: object }> }
  const stmt: Stmt = {
    bind() { return stmt; },
    async all() { return { results: rows, success: true, meta: {} }; },
  };
  return { prepare: () => stmt } as unknown as D1Database;
}

/** The Sprint 1 case-8b minimal battery_fuse row, plus `extra`. */
const parse = (extra: Record<string, unknown> = {}): ReturnType<typeof componentCreateSchema.safeParse> =>
  componentCreateSchema.safeParse({
    id: "t-battery-fuse", component_type: "battery_fuse", manufacturer: "Eltek", model_number: "M-1",
    name: "battery_fuse", source_citation: "test", data_vintage: "test", ...extra,
  });

/** The issues of a failed parse whose path is exactly [field]. */
const issuesAt = (extra: Record<string, unknown>, field: string): { message: string }[] => {
  const result = parse(extra);
  expect(result.success, JSON.stringify(extra)).toBe(false);
  return result.success ? [] : result.error.issues.filter((i) => i.path.length === 1 && i.path[0] === field);
};

describe("migration 0084_power-component-ratings.sql (EBATT-625 Sprint 2)", () => {
  it("T1: should add exactly the three nullable rating columns and nothing else", () => {
    expect(files).toEqual(["0084_power-component-ratings.sql"]);
    for (const stmt of [
      "ALTER TABLE power_components ADD COLUMN breaking_capacity_ka REAL;",
      "ALTER TABLE power_components ADD COLUMN poles INTEGER;",
      "ALTER TABLE power_components ADD COLUMN trip_characteristic TEXT;",
    ]) expect(flat).toContain(stmt);
    expect(flat.match(/\bALTER\b/g)).toHaveLength(3);
    expect(flat).not.toMatch(/\b(CHECK|DROP|DELETE|UPDATE|INSERT|CREATE)\b/);
  });

  it("T2: should record the frozen-path approval in the header", () => {
    expect(sql).toContain("frozen path");
    expect(sql).toContain("operator approves");
  });

  it("T3: should list the ratings in order, outside the 0079 fence, covering every added column", () => {
    expect([...COMPONENT_RATING_COLUMNS]).toEqual([...RATINGS]);
    for (const c of COMPONENT_RATING_COLUMNS) expect(POWER_COMPONENT_COLUMNS as readonly string[]).not.toContain(c);
    const added = [...flat.matchAll(/ADD COLUMN (\w+)/g)].map(([, c]) => c);
    expect(added).toHaveLength(3);
    for (const c of added) expect(COMPONENT_RATING_COLUMNS as readonly string[]).toContain(c);
  });
});

describe("rowToComponentInput: ratings (EBATT-625 Sprint 2)", () => {
  it.each([["no provision", ROW()], ["a slot provision", ROW({ controller_provision: "slot" })]])(
    "T4: should omit null rating keys so a pre-0084 row keeps its exact JSON bytes (%s)",
    (_label, row) => {
      const out = rowToComponentInput({ ...row, ...NO_RATINGS });
      expect(out).not.toBeNull();
      expect(JSON.stringify(out)).toBe(JSON.stringify(rowToComponentInput(row)));
      for (const key of RATINGS) expect(key in (out ?? {}), key).toBe(false);
    },
  );

  it("T5: should map entered ratings exactly, after every pre-0084 key, and only those entered", () => {
    const out = rowToComponentInput(ROW({ breaking_capacity_ka: 10, poles: 2, trip_characteristic: "gG" }));
    expect(out).toMatchObject({ breaking_capacity_ka: 10, poles: 2, trip_characteristic: "gG" });
    expect(Object.keys(out ?? {}).slice(-3)).toEqual([...RATINGS]);
    const polesOnly = rowToComponentInput(ROW({ ...NO_RATINGS, poles: 4 }));
    expect(polesOnly?.poles).toBe(4);
    expect(RATINGS.filter((k) => k in (polesOnly ?? {}))).toEqual(["poles"]);
  });

  it("T6: should carry the rating keys through listComponents only for the rated row", async () => {
    const rated = ROW({ id: "eltek-fuse", component_type: "battery_fuse", breaking_capacity_ka: 10, poles: 2, trip_characteristic: "gG" });
    const unrated = ROW({ id: "eltek-rect", ...NO_RATINGS });
    const out = await listComponents(stubDb([rated, unrated]), "t1", { sector: "dc_power", reviewStatus: "all" });
    expect(out.map((c) => c.id)).toEqual([rated.id, unrated.id]);
    expect(RATINGS.filter((k) => k in out[0])).toEqual([...RATINGS]);
    expect(RATINGS.filter((k) => k in out[1])).toEqual([]);
  });
});

describe("componentCreateSchema: rating fields (EBATT-625 Sprint 2)", () => {
  it("T7: should default the ratings to null, accept entered values, and never require them by class", () => {
    const empty = parse();
    expect(empty.success).toBe(true);
    if (empty.success) expect(RATINGS.map((k) => empty.data[k])).toEqual([null, null, null]);
    const rated = parse({ breaking_capacity_ka: 10, poles: 2, trip_characteristic: "gG" });
    expect(rated.success).toBe(true);
    if (rated.success) expect(RATINGS.map((k) => rated.data[k])).toEqual([10, 2, "gG"]);
    for (const required of Object.values(REQUIRED_BY_CLASS)) {
      for (const k of RATINGS) expect(required as readonly string[]).not.toContain(k);
    }
  });

  it.each([
    ["breaking_capacity_ka", 0], ["breaking_capacity_ka", -1], ["breaking_capacity_ka", Infinity],
    ["poles", 0], ["poles", 9], ["poles", 2.5],
    ["trip_characteristic", "   "], ["trip_characteristic", "x".repeat(MAX_TRIP_CHARACTERISTIC_LENGTH + 1)],
  ])("T8: should reject %s = %j at that field's path", (field, value) => {
    expect(issuesAt({ [field]: value }, field).length).toBeGreaterThan(0);
  });

  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tC", "\rC", "  =1"])(
    "T9: should reject a formula-leading trip_characteristic %j before trim (DP1)",
    (value) => {
      const issues = issuesAt({ trip_characteristic: value }, "trip_characteristic");
      expect(issues.some((i) => i.message.includes("formula")), JSON.stringify(issues)).toBe(true);
    },
  );

  it.each([["  C  ", "C"], ["gG", "gG"], ["Class T", "Class T"]])(
    "T9: should accept trip_characteristic %j and store it trimmed as %j",
    (value, stored) => {
      const result = parse({ trip_characteristic: value });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.trip_characteristic).toBe(stored);
    },
  );
});
