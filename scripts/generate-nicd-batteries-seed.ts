#!/usr/bin/env node
/**
 * generate-nicd-batteries-seed.ts (EBATT-932 Sprint 1)
 *
 * Reads the two committed EverExceed NiCd transcriptions and emits
 * migrations/0129_everexceed-nicd-seed.sql. The pure validation/emission logic lives in
 * scripts/lib/nicd-seed.ts; this wrapper owns only file I/O, matching the 0107 OPzS precedent
 * (scripts/generate-opzs-batteries-seed.ts).
 *
 * Deterministic by construction: code-unit sorts and no timestamps, so regeneration is
 * byte-identical (pinned by src/lib/batteries/__tests__/nicd-seed-integrity.test.ts).
 *
 * The migration number is the only place the number appears; re-check
 * `ls migrations | sort | tail -1` at build time and change MIGRATION_FILENAME in
 * scripts/lib/nicd-seed.ts if it is taken. Tests locate the file by its
 * `_everexceed-nicd-seed.sql` suffix, never by number.
 *
 * Usage: npx tsx scripts/generate-nicd-batteries-seed.ts
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import {
  buildSeedSql,
  DISCHARGE_ROWS_PER_STATEMENT,
  MIGRATION_FILENAME,
} from "./lib/nicd-seed";

const BATTERIES_CSV = "docs/ops/everexceed-ingest/nicd-batteries.csv";
const DISCHARGE_CSV = "docs/ops/everexceed-ingest/nicd-discharge.csv";
const OUTPUT_SQL = `migrations/${MIGRATION_FILENAME}`;

function main(): void {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const batteries = parseCsv(fs.readFileSync(path.join(repoRoot, BATTERIES_CSV), "utf-8")).rows;
  const discharge = parseCsv(fs.readFileSync(path.join(repoRoot, DISCHARGE_CSV), "utf-8")).rows;
  const sql = buildSeedSql({ batteries, discharge });
  fs.writeFileSync(path.join(repoRoot, OUTPUT_SQL), sql, "utf-8");
  console.log(
    `Wrote ${OUTPUT_SQL}: ${batteries.length} batteries, ${discharge.length} discharge rows in ` +
      `${Math.ceil(discharge.length / DISCHARGE_ROWS_PER_STATEMENT)} INSERT statements.`,
  );
}

// Only run main() when invoked directly, so the integrity test can import the pure module.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
