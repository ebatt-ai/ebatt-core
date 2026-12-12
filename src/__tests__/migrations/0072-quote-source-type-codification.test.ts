/**
 * Migration 0072 structural test (EBATT-336, Sprint 1).
 *
 * Like the other migration tests, this asserts the SQL file is well-formed
 * (the suite runs against mocked D1, not real sqlite — the repo has no
 * better-sqlite3 / node:sqlite / miniflare-D1 dependency, so a live INSERT
 * round-trip is not possible here). Real DDL application is verified at deploy
 * time by `wrangler d1 migrations apply --remote` and the post-deploy
 * `SELECT sql FROM sqlite_master WHERE name='quote_requests'` schema probe (the
 * §8.A runtime-acceptance split in
 * docs/plans/EBATT-336-Sprint1-implementation-plan.md).
 *
 * What it fixes: committed migration 0009 restricts quote_requests.source_type
 * to four values, but prod pre-baked 'hybrid_calculator' (hybrid-calculator/*)
 * out-of-band, so a DB rebuilt from migrations already rejects it. Migration
 * 0072 table-rebuilds quote_requests (0009's shape verbatim + the 0012/0028
 * appended columns) with the source_type CHECK REMOVED, moving vocabulary
 * enforcement permanently to the app layer (z.enum(QUOTE_SOURCE_TYPES)). That is
 * what unblocks 'dcsc_configurator' (EBATT-336) with no further migration.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QUOTE_SOURCE_TYPES } from "@/lib/quotes/schemas";

const MIGRATION_PATH = join(
  process.cwd(),
  "migrations",
  "0072_quote-requests-source-type-codification.sql",
);
const sql = readFileSync(MIGRATION_PATH, "utf-8");
// The prose header legitimately says "the source_type CHECK is removed" and
// names the retained CHECKs. Assertions about ABSENCE of DDL run against the
// comment-stripped SQL so they can't false-match the header; PRESENCE
// assertions run against raw `sql`.
const ddl = sql.replace(/--[^\n]*/g, "");

// The 27 columns copied verbatim from migration 0009 (:65-94, ×24) + 0012 (×2)
// + 0028 (×1), in table (append) order.
const EXPECTED_COLUMNS = [
  "id",
  "user_id",
  "title",
  "source_type",
  "source_data_json",
  "chemistry",
  "system_voltage",
  "min_capacity_ah",
  "quantity",
  "cells_per_string",
  "application_type",
  "delivery_region",
  "delivery_country",
  "delivery_city",
  "required_by_date",
  "urgency",
  "requirements_text",
  "design_constraints_json",
  "status",
  "sent_at",
  "expires_at",
  "response_count",
  "created_at",
  "updated_at",
  "accepted_response_id",
  "accepted_at",
  "project_id",
];

describe("migration 0072: quote_requests source_type-CHECK codification", () => {
  it("(1) rebuilds quote_requests via a quote_requests_new scratch table as STRICT", () => {
    expect(sql).toMatch(/CREATE TABLE quote_requests_new/);
    expect(sql).toMatch(/INSERT INTO quote_requests_new/);
    expect(sql).toMatch(/\)\s*STRICT\s*;/);
  });

  it("(2) guards the rebuild with PRAGMA defer_foreign_keys = TRUE", () => {
    expect(sql).toMatch(/PRAGMA defer_foreign_keys\s*=\s*TRUE/i);
  });

  it("(3) removes the source_type CHECK (the whole point of the migration)", () => {
    // Load-bearing negative assertion, against comment-stripped DDL so the
    // header prose can't false-match: the stale CHECK must be gone.
    expect(ddl).not.toMatch(/CHECK\s*\(\s*source_type/i);
    // The column still exists, just without a CHECK.
    expect(ddl).toMatch(/source_type\s+TEXT\s+NOT\s+NULL/i);
  });

  it("(4) retains the chemistry, delivery_region, urgency, and status CHECKs", () => {
    expect(ddl).toMatch(/CHECK\s*\(\s*chemistry\s+IN/i);
    expect(ddl).toMatch(/CHECK\s*\(\s*delivery_region\s+IN/i);
    expect(ddl).toMatch(/CHECK\s*\(\s*urgency\s+IN/i);
    expect(ddl).toMatch(/CHECK\s*\(\s*status\s+IN/i);
    // Spot-check one retained value-list is verbatim from 0009.
    expect(sql).toMatch(
      /CHECK \(status IN \('draft', 'submitted', 'sent', 'responses_received', 'completed', 'expired', 'cancelled'\)\)/,
    );
  });

  it("(5) drops the old table then renames the new one, in that order", () => {
    expect(sql).toMatch(/DROP TABLE quote_requests\s*;/);
    expect(sql).toMatch(
      /ALTER TABLE quote_requests_new RENAME TO quote_requests/,
    );
    const dropIdx = sql.indexOf("DROP TABLE quote_requests;");
    const renameIdx = sql.indexOf(
      "ALTER TABLE quote_requests_new RENAME TO quote_requests",
    );
    expect(dropIdx).toBeGreaterThan(-1);
    expect(renameIdx).toBeGreaterThan(dropIdx);
  });

  it("(6) recreates all five committed indexes by name", () => {
    expect(sql).toMatch(/CREATE INDEX idx_quotes_user ON quote_requests\(user_id\)/);
    expect(sql).toMatch(/CREATE INDEX idx_quotes_status ON quote_requests\(status\)/);
    expect(sql).toMatch(
      /CREATE INDEX idx_quotes_chemistry ON quote_requests\(chemistry\)/,
    );
    expect(sql).toMatch(
      /CREATE INDEX idx_quotes_created ON quote_requests\(created_at\)/,
    );
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS idx_quote_requests_project\s+ON quote_requests\(project_id, created_at DESC\)/,
    );
  });

  it("(7) INSERT..SELECT copies all 27 columns in table order (no data loss)", () => {
    const insertCols = (
      ddl.match(/INSERT INTO quote_requests_new\s*\(([^)]*)\)/i)?.[1] ?? ""
    )
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    const selectCols = (
      ddl.match(/SELECT([\s\S]*?)FROM quote_requests\s*;/i)?.[1] ?? ""
    )
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    expect(insertCols).toEqual(EXPECTED_COLUMNS);
    expect(selectCols).toEqual(EXPECTED_COLUMNS);
    expect(insertCols).toEqual(selectCols);
  });

  it("(8) app-layer enum widens to accept dcsc_configurator (and keeps hybrid_calculator)", () => {
    // The app layer is now the sole source_type enforcement point once the DB
    // CHECK is dropped, so guard the enum edit alongside the migration.
    expect(QUOTE_SOURCE_TYPES).toContain("dcsc_configurator");
    expect(QUOTE_SOURCE_TYPES).toContain("hybrid_calculator");
  });
});
