#!/usr/bin/env -S npx tsx
/**
 * EBATT-965 (SPEC §4.8): operator import of a current-map datasheet CSV.
 *
 *   npx tsx scripts/import-current-maps.ts --csv <path> [--local | --remote] [--apply]
 *
 * Default is print-first: resolve each battery id in the catalogue through a read-only
 * `wrangler d1 execute --json` query, validate every row, print the exact statements the shipped
 * writer would run, and print the apply command. `--apply` writes them to a temp `--file` and
 * deletes it. The real CSV stays outside the repo; this script holds no credentials and no SQL of
 * its own (it renders `currentMapWriteSql` through `renderCurrentMapImportSql`).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCurrentMapCsv, renderCurrentMapImportSql, resolveCurrentMapWrites, selectBatteryIdsSql, CurrentMapImportError, type ResolvedBattery } from "./lib/current-map-import";

const D1 = "DB", CONFIG = "wrangler.jsonc";
const USAGE = "usage: import-current-maps.ts --csv <path> [--local | --remote] [--apply]";
type Options = { csv: string; target: "local" | "remote"; apply: boolean };

function parseArgs(argv: readonly string[]): Options {
  let csv: string | undefined, target: "local" | "remote" = "remote", apply = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--csv") csv = argv[++index];
    else if (arg === "--local") target = "local";
    else if (arg === "--remote") target = "remote";
    else if (arg === "--apply") apply = true;
    else throw new CurrentMapImportError(`${USAGE}\nunknown argument: ${arg}`);
  }
  if (!csv || (argv.includes("--local") && argv.includes("--remote"))) throw new CurrentMapImportError(USAGE);
  return { csv, target, apply };
}

const wranglerBase = (target: Options["target"]): string[] =>
  ["wrangler", "d1", "execute", D1, `--${target}`, "--config", CONFIG];
const runWrangler = (args: string[]): string => execFileSync("npx", args, { encoding: "utf8" });

/** The `--json` read: slice the banner, map battery id → { id, chemistry }, skip SQL NULL. */
function resolvedMap(out: string): Map<number, ResolvedBattery> {
  const map = new Map<number, ResolvedBattery>(), start = out.indexOf("["), end = out.lastIndexOf("]");
  if (start < 0 || end < start) return map;
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{ results?: Array<Record<string, unknown>> }>;
  for (const row of parsed[0]?.results ?? []) {
    if (row.id === null || row.id === undefined || row.id === "null") continue;
    map.set(Number(row.id), { id: Number(row.id), chemistry: String(row.chemistry) });
  }
  return map;
}

export function main(argv: readonly string[] = process.argv.slice(2)): void {
  try {
    const options = parseArgs(argv), csvText = readFileSync(options.csv, "utf8");
    const writes = parseCurrentMapCsv(csvText);
    const resolved = resolvedMap(runWrangler([...wranglerBase(options.target), "--json", "--command", selectBatteryIdsSql(writes)]));
    const validated = resolveCurrentMapWrites(writes, resolved), sql = renderCurrentMapImportSql(validated);
    const written = validated.reduce((sum, write) => sum + write.cells.length, 0);
    console.error(`${validated.length} battery(ies), ${written} cell(s)`);
    if (!options.apply) {
      console.log(sql);
      console.error(`Apply with: npx wrangler d1 execute ${D1} --${options.target} --config ${CONFIG} --file <this-output>.sql`);
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "ebatt-965-import-")), file = join(dir, "import.sql");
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
