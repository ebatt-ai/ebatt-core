#!/usr/bin/env node
/** Reads the correction CSV and writes the generated migration (EBATT-978 Sprint 1); the pure
 * logic lives in `scripts/lib/vrla-correction-seed.ts`. Usage:
 * `npx tsx scripts/generate-vrla-correction-seed.ts` (deterministic, byte-identical). */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import { buildCorrectionSql, OUTPUT_PATH } from "./lib/vrla-correction-seed";
const CORRECTION_CSV = "docs/ops/everexceed-ingest/vrla-correction-discharge.csv";
function main(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const rows = parseCsv(fs.readFileSync(path.join(root, CORRECTION_CSV), "utf-8")).rows;
  fs.writeFileSync(path.join(root, OUTPUT_PATH), buildCorrectionSql({ correction: rows }), "utf-8");
  console.log(`Wrote ${OUTPUT_PATH}: ${rows.length} discharge rows.`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
