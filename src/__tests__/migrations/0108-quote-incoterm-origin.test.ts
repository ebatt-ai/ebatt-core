/**
 * EBATT-805 Sprint 1 — migration 0108 adds `incoterm` and `origin_country` to
 * `quote_responses` and to `offers` (K2.1, owner decision OD-6).
 *
 * Real SQLite (Node 22 `node:sqlite` via scripts/lib/local-d1-sqlite.ts) with the full migration
 * history applied in filename order. Proves: the file is the only 0108 (M1), the SQL is additive
 * only and carries no DEFAULT/CHECK (M1), the four columns exist as nullable TEXT with no default
 * (M2), and rows seeded before the migration survive untouched with both new columns NULL (M3/M4,
 * amendment 5).
 * Does NOT prove: production state — the operator applies 0108 remotely at the deploy gate.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSqlOn, openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const FILE = "0108_quote-incoterm-origin.sql";
const sql = readFileSync(join(dir, FILE), "utf-8");
/** Comment-stripped SQL, for the "additive only" assertion (M1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const COLUMNS = ["incoterm", "origin_country"];

let tmpRoot: string;
let template: string;

/** Applies every migration except 0108, in filename order, to a template database. */
function buildTemplate(file: string): void {
  const db = openSqlite(file);
  try {
    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".sql") && name !== FILE)
      .sort();
    expect(files.length).toBeGreaterThan(100);
    for (const name of files) execSqlOn(db, readFileSync(join(dir, name), "utf8"));
  } finally {
    db.close();
  }
}

beforeAll(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "ebatt-805-0108-"));
  template = join(tmpRoot, "template.sqlite");
  buildTemplate(template);
}, 120_000);

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

/** A throwaway copy of the pre-0108 template, seeded with one row per table. */
function openSeeded(label: string): SqliteDb {
  const file = join(tmpRoot, `${label}.sqlite`);
  copyFileSync(template, file);
  const db = openSqlite(file);
  // node:sqlite enables foreign keys by default; turn them off so the fixture rows need only
  // their NOT NULL columns (the template's full history is already applied).
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec(
    "INSERT INTO quote_responses (id, quote_request_id, manufacturer_id, battery_snapshot_json, " +
      "offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage, " +
      "unit_price_amount, unit_price_currency, quantity_offered, lead_time_days) VALUES " +
      "('resp-805', 'quote-805', 1, '{}', 'Model-805', 'VRLA', 100, 12, 50, 'USD', 1, 14)",
  );
  db.exec(
    "INSERT INTO offers (id, product_id, currency) VALUES ('ofr-805', 'prd-805', 'USD')",
  );
  return db;
}

const rows = (db: SqliteDb, query: string): Row[] => execSqlOn(db, query);

describe("EBATT-805 Sprint 1 — migration 0108 quote replies and offers", () => {
  it("M1: should be the only 0108 file and add exactly four TEXT columns", () => {
    expect(readdirSync(dir).filter((f) => f.startsWith("0108"))).toEqual([FILE]);
    expect(flat).toBe(
      "ALTER TABLE quote_responses ADD COLUMN incoterm TEXT; " +
        "ALTER TABLE quote_responses ADD COLUMN origin_country TEXT; " +
        "ALTER TABLE offers ADD COLUMN incoterm TEXT; " +
        "ALTER TABLE offers ADD COLUMN origin_country TEXT;",
    );
    expect(flat).not.toMatch(/\b(DROP|CREATE|INSERT|UPDATE|DEFAULT|CHECK|REFERENCES|NOT NULL)\b/i);
  });

  it("M2: should give all four columns type TEXT, nullable, no default", () => {
    const db = openSeeded("shape");
    try {
      db.exec(sql);
      for (const table of ["quote_responses", "offers"]) {
        const info = rows(db, `PRAGMA table_info(${table})`).filter((c) =>
          COLUMNS.includes(String(c.name)),
        );
        expect(
          info.map(({ name, type, notnull, dflt_value }) => ({ name, type, notnull, dflt_value })),
        ).toEqual([
          { name: "incoterm", type: "TEXT", notnull: 0, dflt_value: null },
          { name: "origin_country", type: "TEXT", notnull: 0, dflt_value: null },
        ]);
      }
    } finally {
      db.close();
    }
  });

  it("M3: should leave the rows seeded before 0108 in place and untouched", () => {
    const db = openSeeded("rows");
    try {
      const quoteBefore = rows(db, "SELECT * FROM quote_responses ORDER BY id");
      const offerBefore = rows(db, "SELECT * FROM offers ORDER BY id");
      expect(quoteBefore).toHaveLength(1);
      expect(offerBefore).toHaveLength(1);

      db.exec(sql);

      expect(rows(db, "SELECT COUNT(*) AS n FROM quote_responses")).toEqual([{ n: 1 }]);
      expect(rows(db, "SELECT COUNT(*) AS n FROM offers")).toEqual([{ n: 1 }]);
      const quoteAfter = rows(db, "SELECT * FROM quote_responses ORDER BY id");
      const offerAfter = rows(db, "SELECT * FROM offers ORDER BY id");
      const { incoterm: qi, origin_country: qo, ...quoteRest } = quoteAfter[0];
      const { incoterm: oi, origin_country: oo, ...offerRest } = offerAfter[0];
      expect({ incoterm: qi, origin_country: qo }).toEqual({ incoterm: null, origin_country: null });
      expect({ incoterm: oi, origin_country: oo }).toEqual({ incoterm: null, origin_country: null });
      expect(quoteRest).toEqual(quoteBefore[0]);
      expect(offerRest).toEqual(offerBefore[0]);
    } finally {
      db.close();
    }
  });

  it("M4: should accept the columns on the seeded rows", () => {
    const db = openSeeded("writable");
    try {
      db.exec(sql);
      db.exec("UPDATE quote_responses SET incoterm = 'CIF', origin_country = 'CN' WHERE id = 'resp-805'");
      db.exec("UPDATE offers SET incoterm = 'FOB', origin_country = 'CN' WHERE id = 'ofr-805'");
      expect(
        rows(db, "SELECT incoterm, origin_country FROM quote_responses WHERE id = 'resp-805'"),
      ).toEqual([{ incoterm: "CIF", origin_country: "CN" }]);
      expect(rows(db, "SELECT incoterm, origin_country FROM offers WHERE id = 'ofr-805'")).toEqual([
        { incoterm: "FOB", origin_country: "CN" },
      ]);
    } finally {
      db.close();
    }
  });
});
