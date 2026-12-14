#!/usr/bin/env node
/**
 * generate-nicd-withdrawal.ts (EBATT-992 Sprint 2)
 *
 * Reads the committed EverExceed NiCd battery transcription and emits
 * migrations/0137_everexceed-nicd-withdrawal.sql. The pure validation/emission logic lives in
 * scripts/lib/nicd-seed.ts (`buildWithdrawalSql`); this wrapper owns only file I/O, matching the
 * 0129 generator (scripts/generate-nicd-batteries-seed.ts).
 *
 * Deterministic by construction: a code-unit sort and no timestamps, so regeneration is
 * byte-identical (pinned by src/lib/batteries/__tests__/nicd-seed-integrity.test.ts).
 *
 * The migration number is the only place the number appears; re-check
 * `ls migrations | sort | tail -1` at build time and change WITHDRAWAL_MIGRATION_FILENAME in
 * scripts/lib/nicd-seed.ts if it is taken. Tests locate the file by its
 * `_everexceed-nicd-withdrawal.sql` suffix, never by number.
 *
 * Usage: npx tsx scripts/generate-nicd-withdrawal.ts
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import { buildWithdrawalSql, WITHDRAWAL_OUTPUT_PATH } from "./lib/nicd-seed";

const BATTERIES_CSV = "docs/ops/everexceed-ingest/nicd-batteries.csv";

function main(): void {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const batteries = parseCsv(fs.readFileSync(path.join(repoRoot, BATTERIES_CSV), "utf-8")).rows;
  const sql = buildWithdrawalSql({ batteries });
  fs.writeFileSync(path.join(repoRoot, WITHDRAWAL_OUTPUT_PATH), sql, "utf-8");
  console.log(`Wrote ${WITHDRAWAL_OUTPUT_PATH}: ${batteries.length} names.`);
}

// Only run main() when invoked directly, so the integrity test can import the pure module.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
