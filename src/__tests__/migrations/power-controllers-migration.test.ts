/**
 * EBATT-603 Sprint 2: migration 0083 (controller_provision + the three Eltek controllers) and the
 * read-side narrowing in rowToComponentInput (spec §5 Sprint 2, T2–T10).
 *
 * Structural only for the SQL: the suite has no real SQLite, so green here means the TEXT has the
 * right shape, NOT that D1 accepts it. Real application of 0083 is RA-603a
 * (scripts/verify-dsc-controller.ts). Every assertion runs against the comment-stripped `flat`
 * text; no §4.3 citation contains `--`, so stripping never cuts into a string literal.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database } from "@/lib/cloudflare-types";
import { listComponents } from "@/lib/components/queries";
import { componentCreateSchema } from "@/lib/components/schemas";
import {
  CONTROLLER_PROVISIONS, POWER_COMPONENT_COLUMNS, PROVISION_CONTROLLER_IDS, rowToComponentInput,
  type PowerComponentRow,
} from "@/lib/components/types";
import { EQUIPMENT_PANEL_TYPES, panelRows } from "@/app/room-layout-3d/equipment-mode";

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_power-controllers\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");
const seed = readFileSync(join(dir, "0080_power-components-seed.sql"), "utf-8");

/** Spec §2.1: the evidenced provision of every 0080 sub-rack. */
const EXPECTED_PROVISIONS: Record<string, string> = {
  "eltek-flatpack-s-shelf-1u-19in-5pos-ctrl": "slot",
  "eltek-flatpack-s-shelf-1u-19in-6pos": "external",
  "eltek-flatpack-s-system-1u-19in-2pos": "integrated",
  "eltek-flatpack-s-system-1u-19in-3pos": "integrated",
  "eltek-flatpack-s-24v-2u-19in-3pos-std": "integrated",
  "eltek-flatpack-s-24v-2u-19in-3pos-lvbd": "integrated",
  "eltek-flatpack2-integrated-2u-19in-4pos": "integrated",
};

const ELTEK = "(SELECT id FROM manufacturers WHERE name = 'Eltek')";
/** Spec §4.3: each controller INSERT's exact VALUES prefix, up to the source_citation literal. */
const INSERT_PREFIXES: Record<string, string> = {
  "eltek-smartpack-s": `('eltek-smartpack-s', 'controller', 'dc_power', NULL, ${ELTEK}, '242100.410', 'Smartpack S controller (plug-in, occupies a Flatpack S shelf controller position)', 72.2, 43, 220.7, NULL, NULL, 3.1, '`,
  "eltek-smartpack-s-panelmount": `('eltek-smartpack-s-panelmount', 'controller', 'dc_power', NULL, ${ELTEK}, '242100.415', 'Smartpack S Panel Mount controller', 232.2, 76.2, 33, NULL, NULL, 3.1, '`,
  "eltek-smartpack2-touch": `('eltek-smartpack2-touch', 'controller', 'dc_power', NULL, ${ELTEK}, '242100.510', 'Smartpack2 Touch controller', 174, 78, 41, NULL, NULL, 5.4, '`,
};

const ROW = (overrides: Partial<PowerComponentRow> = {}): PowerComponentRow => ({
  ...Object.fromEntries(POWER_COMPONENT_COLUMNS.map((c) => [c, null])),
  id: "eltek-a", component_type: "rectifier_module", sector: "dc_power", manufacturer_id: 1,
  manufacturer_name: "Eltek", model_number: "M1", name: "N", source_citation: "c",
  review_status: "unreviewed", data_vintage: "v", created_at: 0, ...overrides,
}) as PowerComponentRow;

const SHELF = ROW({ id: "eltek-flatpack-s-shelf-1u-19in-5pos-ctrl", component_type: "subrack", controller_provision: "slot" });
const CONTROLLER = ROW({
  id: "eltek-smartpack-s", component_type: "controller", model_number: "242100.410",
  width_mm: 72.2, height_mm: 43, depth_mm: 220.7, heat_load_w: 3.1, controller_provision: null,
});

/** The recorder shape of component-queries.test.ts: all() returns `rows`, whatever the SQL. */
function stubDb(rows: PowerComponentRow[]): D1Database {
  interface Stmt { bind(): Stmt; all(): Promise<{ results: PowerComponentRow[]; success: boolean; meta: object }> }
  const stmt: Stmt = {
    bind() { return stmt; },
    async all() { return { results: rows, success: true, meta: {} }; },
  };
  return { prepare: () => stmt } as unknown as D1Database;
}

describe("migration 0083_power-controllers.sql (EBATT-603 Sprint 2)", () => {
  it("T2: exactly one power-controllers migration; one ADD COLUMN, no CHECK/DROP/DELETE", () => {
    expect(files).toHaveLength(1);
    expect(flat).toContain("ALTER TABLE power_components ADD COLUMN controller_provision TEXT;");
    expect(flat.match(/\bALTER\b/g)).toHaveLength(1);
    expect(flat).not.toMatch(/\b(CHECK|DROP|DELETE)\b/);
  });

  it("T3: the provision UPDATEs equal the spec §2.1 map exactly, all in CONTROLLER_PROVISIONS", () => {
    const re = /UPDATE power_components SET controller_provision = '([a-z]+)' WHERE id = '([a-z0-9-]+)';/g;
    const parsed = [...flat.matchAll(re)].map(([, value, id]) => [id, value] as const);
    expect(flat.match(/\bUPDATE\b/g)).toHaveLength(parsed.length);
    expect(Object.fromEntries(parsed)).toEqual(EXPECTED_PROVISIONS);
    expect(parsed).toHaveLength(Object.keys(EXPECTED_PROVISIONS).length);
    for (const [, value] of parsed) expect(CONTROLLER_PROVISIONS).toContain(value);
  });

  it("T4: every updated id is a 0080 subrack, and 0080 has exactly 7 subracks", () => {
    for (const id of Object.keys(EXPECTED_PROVISIONS)) expect(seed).toContain(`('${id}', 'subrack',`);
    expect(seed.split("', 'subrack',").length - 1).toBe(7);
  });

  it("T5: exactly 3 controller INSERTs with their exact prefix tuples, unreviewed, public-2026-10", () => {
    const inserts = flat.split(/(?=INSERT INTO power_components)/).filter((s) => s.startsWith("INSERT INTO power_components"));
    expect(inserts).toHaveLength(3);
    for (const [id, prefix] of Object.entries(INSERT_PREFIXES)) {
      const stmt = inserts.find((s) => s.includes(`VALUES ('${id}',`)) ?? "";
      expect(stmt, id).toContain(prefix);
      expect(stmt.trimEnd(), id).toMatch(/'unreviewed', 'public-2026-10'\);$/);
    }
    const touch = inserts.find((s) => s.includes("VALUES ('eltek-smartpack2-touch',")) ?? "";
    expect(touch).toContain("datasheet filename");
    expect(touch).toContain("not printed on the page");
  });

  it("T6: PROVISION_CONTROLLER_IDS maps into the seeded controllers; the vocabulary is pinned", () => {
    for (const id of Object.values(PROVISION_CONTROLLER_IDS)) expect(Object.keys(INSERT_PREFIXES)).toContain(id);
    expect(CONTROLLER_PROVISIONS).toEqual(["integrated", "slot", "external"]);
  });
});

describe("rowToComponentInput: controller_provision (EBATT-603 Sprint 2)", () => {
  it("T7: a known provision is kept; NULL/absent is omitted (never null); an unknown value drops the row", () => {
    expect(rowToComponentInput(ROW({ controller_provision: "slot" }))?.controller_provision).toBe("slot");
    for (const row of [ROW({ controller_provision: null }), ROW()]) {
      const out = rowToComponentInput(row);
      expect(out).not.toBeNull();
      expect("controller_provision" in (out ?? {})).toBe(false);
      expect(JSON.stringify(out)).not.toContain("controller_provision");
    }
    expect(rowToComponentInput(ROW({ controller_provision: "bogus" }))).toBeNull();
  });

  it("T8: a controller row maps with u_height, weight_kg and series all null", () => {
    const out = rowToComponentInput(CONTROLLER);
    expect(out).not.toBeNull();
    expect(out?.component_type).toBe("controller");
    expect([out?.u_height, out?.weight_kg, out?.series]).toEqual([null, null, null]);
  });

  it("T9: listComponents returns shelf, rectifier and controller; only the shelf carries the provision", async () => {
    const rect = ROW({ id: "eltek-flatpack-s-48-1800-he", controller_provision: null });
    const out = await listComponents(stubDb([SHELF, rect, CONTROLLER]), "t1", { sector: "dc_power", reviewStatus: "all" });
    expect(out.map((c) => c.id)).toEqual([SHELF.id, rect.id, CONTROLLER.id]);
    expect(out.map((c) => ("controller_provision" in c ? c.controller_provision : "absent"))).toEqual(["slot", "absent", "absent"]);
  });

  it("T10: the create schema accepts Smartpack S; the panel checklist never lists a controller", () => {
    const parsed = componentCreateSchema.safeParse({
      id: "eltek-smartpack-s", component_type: "controller", manufacturer: "Eltek", model_number: "242100.410",
      name: "Smartpack S controller (plug-in, occupies a Flatpack S shelf controller position)",
      width_mm: 72.2, height_mm: 43, depth_mm: 220.7, heat_load_w: 3.1,
      source_citation: "https://www.delta-americas.com/en-US/products/eltek/smartpack-s", data_vintage: "public-2026-10",
    });
    expect(parsed.success).toBe(true);
    const controllerRow = rowToComponentInput(CONTROLLER);
    const distRow = rowToComponentInput(ROW({ id: "eltek-dist", component_type: "dc_distribution", u_height: 1 }));
    expect(controllerRow && distRow).toBeTruthy();
    if (!controllerRow || !distRow) return;
    expect(panelRows([controllerRow, distRow]).map((c) => c.id)).toEqual(["eltek-dist"]);
    expect(EQUIPMENT_PANEL_TYPES).not.toContain("controller");
  });
});
