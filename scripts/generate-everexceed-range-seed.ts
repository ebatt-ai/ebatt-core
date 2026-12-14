/**
 * generate-everexceed-range-seed.ts (EBATT-990 Sprint 2): reads the four committed CSVs and writes
 * migrations/0136_everexceed-high-rate-deep-cycle-gel.sql. File I/O only; the pure module validates
 * and emits. Usage: npx tsx scripts/generate-everexceed-range-seed.ts
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import { buildSeedSql, OUTPUT_PATH, RANGES } from "./lib/everexceed-range-seed";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): Record<string, string>[] => parseCsv(fs.readFileSync(path.join(root, rel), "utf-8")).rows;
const input = {
  "high-rate": { batteries: read(RANGES["high-rate"].batteriesCsv), discharge: read(RANGES["high-rate"].dischargeCsv) },
  "deep-cycle-gel": { batteries: read(RANGES["deep-cycle-gel"].batteriesCsv), discharge: read(RANGES["deep-cycle-gel"].dischargeCsv) },
};
// Run only when invoked directly, so importing the wrapper never writes.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const sql = buildSeedSql(input);
  fs.writeFileSync(path.join(root, OUTPUT_PATH), sql, "utf-8");
  console.log(`Wrote ${OUTPUT_PATH} (${sql.length} bytes).`);
}
