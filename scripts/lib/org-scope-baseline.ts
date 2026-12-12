/**
 * Baseline I/O and hit classification for `scripts/org-scope-guard.ts`
 * (EBATT-673, EBATT-681 A6). Split out under the guard's 320-line cap (FB4);
 * the guard re-exports every symbol here, so imports from
 * `scripts/org-scope-guard` keep working.
 *
 * The baseline is shrink-only: a file goes in only if it cannot move to the
 * kernel yet, and the guard fails on a stale entry so the list may only get
 * shorter. EBATT-681 adds `extensionFiles`, a per-file, per-table
 * acknowledgement for the three EBATT-681 tables only (A6): `files` no longer
 * covers those tables, and `loadExtensionBaseline` rejects a core table, so
 * `project_contexts` can never be acknowledged this way.
 */
import * as fs from "node:fs";
import * as path from "node:path";

/** The org-owned tables this guard covers (EBATT-673 + EBATT-681 + EBATT-688 + EBATT-689). */
export const ORG_OWNED_TABLES = [
  "project_contexts",
  "doc_register",
  "project_document_uploads",
  "quote_requests",
  "hybrid_simulations",
  "user_batteries",
  "org_overlays",
  "offers",
] as const;
export type OrgOwnedTable = (typeof ORG_OWNED_TABLES)[number];

/** EBATT-681 tables: acknowledged only per file and table via `extensionFiles` (A6), never via `files`. */
export const EXTENSION_TABLES: readonly OrgOwnedTable[] = [
  "quote_requests",
  "hybrid_simulations",
  "user_batteries",
];

const EXTENSION_TABLE_SET = new Set<string>(EXTENSION_TABLES);

/** The shrink-only list of files that still hold an unscoped site. */
export const BASELINE_PATH = "scripts/org-scope-baseline.json";

export interface OrgScopeHit {
  file: string;
  line: number;
  table: string;
  text: string;
}

/**
 * Blocking = hits outside both acknowledgements. An EBATT-681 table is
 * acknowledged only by an `extensionFiles` pair; every other hit only by
 * `files`. Stale covers both kinds of unused entry (a file with no core-table
 * hit, and an extension pair with no hit, rendered as `<file> [<table>]`).
 */
export function evaluate(
  hits: OrgScopeHit[],
  baseline: readonly string[],
  extension: Readonly<Record<string, readonly string[]>> = {},
): { blocking: OrgScopeHit[]; acknowledged: OrgScopeHit[]; stale: string[] } {
  const known = new Set(baseline);
  const isAcknowledged = (hit: OrgScopeHit): boolean =>
    EXTENSION_TABLE_SET.has(hit.table)
      ? extension[hit.file]?.includes(hit.table) === true
      : known.has(hit.file);
  const coreHitFiles = new Set(
    hits.filter((h) => !EXTENSION_TABLE_SET.has(h.table)).map((h) => h.file),
  );
  const pairs = new Set(hits.map((h) => `${h.file} [${h.table}]`));
  const stale = [
    ...baseline.filter((f) => !coreHitFiles.has(f)),
    ...Object.entries(extension).flatMap(([file, tables]) =>
      tables
        .filter((table) => !pairs.has(`${file} [${table}]`))
        .map((table) => `${file} [${table}]`),
    ),
  ];
  return {
    blocking: hits.filter((h) => !isAcknowledged(h)),
    acknowledged: hits.filter(isAcknowledged),
    stale,
  };
}

/**
 * Read the committed baseline under `rootDir`; an absent file is an empty
 * baseline. `files` must be an array of strings; `comment`/`notTracked` are
 * ignored by the guard.
 */
export function loadBaseline(rootDir: string = process.cwd()): string[] {
  const baselinePath = path.join(rootDir, BASELINE_PATH);
  if (!fs.existsSync(baselinePath)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  } catch (error) {
    throw new Error(`${BASELINE_PATH}: ${(error as Error).message}`);
  }
  const files = (parsed as { files?: unknown } | null)?.files;
  if (!Array.isArray(files) || files.some((file) => typeof file !== "string")) {
    throw new Error(`${BASELINE_PATH}: "files" must be an array of strings`);
  }
  return files;
}

/**
 * Read `extensionFiles` (EBATT-681 A6) under `rootDir`; an absent file or key
 * is `{}`. Each value must be an array of EBATT-681 table names; a core table
 * (or a non-array) throws, so `project_contexts` can never be acknowledged for
 * a file through this list.
 */
export function loadExtensionBaseline(
  rootDir: string = process.cwd(),
): Record<string, string[]> {
  const baselinePath = path.join(rootDir, BASELINE_PATH);
  if (!fs.existsSync(baselinePath)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  } catch (error) {
    throw new Error(`${BASELINE_PATH}: ${(error as Error).message}`);
  }
  const extension = (parsed as { extensionFiles?: unknown } | null)?.extensionFiles;
  if (extension === undefined) return {};
  const invalid = `${BASELINE_PATH}: "extensionFiles" must map files to EBATT-681 table names`;
  if (extension === null || typeof extension !== "object" || Array.isArray(extension)) {
    throw new Error(invalid);
  }
  const result: Record<string, string[]> = {};
  for (const [file, tables] of Object.entries(extension as Record<string, unknown>)) {
    if (
      !Array.isArray(tables) ||
      tables.some((table) => typeof table !== "string" || !EXTENSION_TABLE_SET.has(table))
    ) {
      throw new Error(invalid);
    }
    result[file] = tables as string[];
  }
  return result;
}
