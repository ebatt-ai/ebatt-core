#!/usr/bin/env -S npx tsx
/**
 * EBATT-940 Sprint 3 (SPEC §4.4): operator import of a lithium-module datasheet CSV.
 *
 *   npx tsx scripts/import-lithium-modules.ts --csv <path> [--local | --remote] [--apply]
 *
 * Default is print-first: resolve each (manufacturer, model_name) in the catalogue through a
 * read-only `wrangler d1 execute --json` query, validate every row, print the exact statements the
 * shipped writer would run, and print the apply command. `--apply` writes them to a temp `--file`
 * and deletes it. The real CSV stays outside the repo; this script holds no credentials and no SQL
 * of its own (it renders `lithiumModuleWriteSql` through `renderLithiumImportSql`).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import { LithiumImportError, parseLithiumCsv, productKey, renderLithiumImportSql, resolveLithiumWrites, selectBatteryIdsSql, type ResolvedBattery } from "./lib/lithium-import";

const D1 = "DB", CONFIG = "wrangler.jsonc";
const USAGE = "usage: import-lithium-modules.ts --csv <path> [--local | --remote] [--apply]";
type Options = { csv: string; target: "local" | "remote"; apply: boolean };

function parseArgs(argv: readonly string[]): Options {
  let csv: string | undefined, target: "local" | "remote" = "remote", apply = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--csv") csv = argv[++index];
    else if (arg === "--local") target = "local";
    else if (arg === "--remote") target = "remote";
    else if (arg === "--apply") apply = true;
    else throw new LithiumImportError(`${USAGE}\nunknown argument: ${arg}`);
  }
  if (!csv || (argv.includes("--local") && argv.includes("--remote"))) throw new LithiumImportError(USAGE);
  return { csv, target, apply };
}

const wranglerBase = (target: Options["target"]): string[] =>
  ["wrangler", "d1", "execute", D1, `--${target}`, "--config", CONFIG];
const runWrangler = (args: string[]): string => execFileSync("npx", args, { encoding: "utf8" });

/** The D7 `--json` read: slice the banner, map productKey → { id, chemistry }, skip SQL NULL. */
function resolvedMap(out: string): Map<string, ResolvedBattery> {
  const map = new Map<string, ResolvedBattery>(), start = out.indexOf("["), end = out.lastIndexOf("]");
  if (start < 0 || end < start) return map;
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{ results?: Array<Record<string, unknown>> }>;
  for (const row of parsed[0]?.results ?? []) {
    if (row.id === null || row.id === undefined || row.id === "null") continue;
    map.set(productKey(String(row.manufacturer_name), String(row.model_name)), { id: Number(row.id), chemistry: String(row.chemistry) });
  }
  return map;
}

/** Printed-`N/A` table rows are dropped by the parser; the CLI reports how many. */
const skippedTableRows = (csvText: string, written: number): number =>
  Math.max(0, parseCsv(csvText).rows.filter((row) => (row.record_type ?? "").trim().toLowerCase() === "table").length - written);

export function main(argv: readonly string[] = process.argv.slice(2)): void {
  try {
    const options = parseArgs(argv), csvText = readFileSync(options.csv, "utf8");
    const products = parseLithiumCsv(csvText);
    const resolved = resolvedMap(runWrangler([...wranglerBase(options.target), "--json", "--command", selectBatteryIdsSql(products)]));
    const writes = resolveLithiumWrites(products, resolved), sql = renderLithiumImportSql(writes);
    const written = writes.reduce((sum, write) => sum + write.tables.length, 0);
    console.error(`${products.length} product(s), ${written} table row(s), ${skippedTableRows(csvText, written)} skipped as N/A`);
    if (!options.apply) {
      console.log(sql);
      console.error(`Apply with: npx wrangler d1 execute ${D1} --${options.target} --config ${CONFIG} --file <this-output>.sql`);
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "ebatt-940-import-")), file = join(dir, "import.sql");
    try {
      writeFileSync(file, sql, "utf8");
      runWrangler([...wranglerBase(options.target), "--file", file]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();