#!/usr/bin/env node
/**
 * org-scope-guard.ts
 *
 * Static guard for ADR-049 rule 2 (EBATT-673, extended by EBATT-681): a code
 * path that reads or updates one of the org-owned tables must carry an org
 * predicate. The seven tables are listed once in `ORG_OWNED_TABLES`:
 * `project_contexts`, `doc_register` and `project_document_uploads` from
 * MT_P1B_S2/EBATT-673, plus `quote_requests`, `hybrid_simulations` and
 * `user_batteries` from MT_P1B_S3/EBATT-681, plus `org_overlays` from
 * MT_P2_S2/EBATT-688. The runtime rule itself lives in the kernel,
 * `src/lib/data/project-scope.ts`; this script finds SQL that bypasses it.
 *
 * What counts as scoped (D15, quoting binding amendment A7):
 *   - an occurrence is scoped only when the *same literal* names
 *     `<table>.org_id` or `<alias>.org_id` for that occurrence;
 *   - a literal assembled with `${…orgSql…}` (the kernel clause) is scoped as
 *     a whole, because the outer row's clause also scopes a correlated
 *     subquery;
 *   - a literal carrying the reviewed `-- org-scope: platform` annotation is
 *     scoped as a whole.
 * A bare `org_id`, another table's `m.org_id`, or `buyer_org_id` does NOT
 * count. That is what makes the pre-change ACCEPT_SQL a hit.
 *
 * Known limit (ADR-049 records it): statements assembled from several
 * `+`-joined literals, or with an interpolated table name, are judged per
 * literal, so such a site can escape detection. Put it in the baseline or move
 * it to the kernel.
 *
 * The baseline (`scripts/org-scope-baseline.json`) is shrink-only: a file goes
 * in only if it cannot move to the kernel yet, and the guard fails on a stale
 * entry so the list may only get shorter. EBATT-681 adds `extensionFiles`, a
 * per-file, per-table acknowledgement for the three EBATT-681 tables only (A6):
 * `files` no longer covers those tables, and `loadExtensionBaseline` rejects a
 * core table, so `project_contexts` can never be acknowledged this way.
 * `main()` reads both from `BASELINE_PATH` (absent file = empty baseline), so
 * every hit is blocking when the file is missing.
 * Exit 1 means a new unscoped site or a stale baseline entry; exit 2 means the
 * scan itself failed.
 *
 * Usage:
 *   npx tsx scripts/org-scope-guard.ts
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { extractStringLiterals } from "./lib/sql-string-literals";
import {
  BASELINE_PATH,
  EXTENSION_TABLES,
  ORG_OWNED_TABLES,
  evaluate,
  loadBaseline,
  loadExtensionBaseline,
  type OrgOwnedTable,
  type OrgScopeHit,
} from "./lib/org-scope-baseline";

// Re-exported so `scripts/org-scope-guard` stays the import path for tests.
export {
  BASELINE_PATH,
  EXTENSION_TABLES,
  ORG_OWNED_TABLES,
  evaluate,
  loadBaseline,
  loadExtensionBaseline,
};
export type { OrgOwnedTable, OrgScopeHit };

/** Scanned roots; test files (__tests__ directories, *.test.*, *.spec.*) are skipped. */
export const GUARD_ROOTS = ["src", "ee"] as const;

/** Reviewed platform-wide exception. Sprint 6 counts these annotations. */
export const PLATFORM_ANNOTATION = /--\s*org-scope:\s*platform\b/;

/** A string literal that reads, joins or updates an org-owned table. INSERT has no predicate. */
const STATEMENT_G = new RegExp(
  String.raw`\b(?:FROM|JOIN|UPDATE)\s+(${ORG_OWNED_TABLES.join("|")})\b(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?`,
  "gi",
);

/** Words that follow a table name but are not an alias. */
const SQL_KEYWORDS = new Set([
  "where",
  "set",
  "on",
  "join",
  "left",
  "inner",
  "cross",
  "outer",
  "group",
  "order",
  "limit",
  "as",
  "using",
  "union",
  "window",
  "having",
  "indexed",
  "not",
  "values",
  "returning",
]);

/** Literal-wide scoping through the kernel clause. */
const ORG_SQL_INTERPOLATION = /\$\{[^}]*\borgSql\b[^}]*\}/;

/** True when `literal` names `<table>.org_id` or `<alias>.org_id` for this occurrence. */
export function isScopedOccurrence(
  literal: string,
  table: string,
  alias: string | null,
): boolean {
  const names = alias === null ? [table] : [table, alias];
  return names.some((name) => {
    const pattern = new RegExp(`(?:^|[^A-Za-z0-9_.])${name}\\.org_id\\b`);
    return pattern.test(literal);
  });
}

function firstLine(text: string, limit = 120): string {
  return text.replace(/\s+/g, " ").trim().slice(0, limit);
}

/** Hits in one file's source; one hit per table per literal, at the literal's first line. */
export function scanSource(relPath: string, source: string): OrgScopeHit[] {
  const extracted = extractStringLiterals(source);
  if (extracted.unterminatedTemplateLine !== null) {
    throw new Error(
      `${relPath}:${extracted.unterminatedTemplateLine}: unterminated template literal — cannot scan reliably`,
    );
  }
  const hits: OrgScopeHit[] = [];
  for (const literal of extracted.literals) {
    if (ORG_SQL_INTERPOLATION.test(literal.text) || PLATFORM_ANNOTATION.test(literal.text)) {
      continue;
    }
    const reported = new Set<string>();
    for (const match of literal.text.matchAll(STATEMENT_G)) {
      const table = match[1];
      const rawAlias = match[2];
      const alias =
        rawAlias !== undefined && !SQL_KEYWORDS.has(rawAlias.toLowerCase())
          ? rawAlias
          : null;
      if (reported.has(table) || isScopedOccurrence(literal.text, table, alias)) continue;
      reported.add(table);
      hits.push({
        file: relPath,
        line: literal.line,
        table,
        text: firstLine(literal.text),
      });
    }
  }
  return hits;
}

const TEST_DIR = "__tests__";
const TEST_FILE = /\.(test|spec)\.tsx?$/;

function collectSourceFiles(rootDir: string): string[] {
  const files: string[] = [];
  for (const root of GUARD_ROOTS) {
    const start = path.join(rootDir, root);
    if (!fs.existsSync(start)) continue;
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name === TEST_DIR || entry.name === "node_modules") continue;
          walk(path.join(dir, entry.name));
        } else if (
          /\.tsx?$/.test(entry.name) &&
          !TEST_FILE.test(entry.name)
        ) {
          files.push(path.relative(rootDir, path.join(dir, entry.name)));
        }
      }
    };
    walk(start);
  }
  return files.map((file) => file.split(path.sep).join("/")).sort();
}

/** Hits for every scanned file under `rootDir`, ordered by file then line. */
export function scanOrgScope(rootDir: string = process.cwd()): OrgScopeHit[] {
  const hits: OrgScopeHit[] = [];
  for (const relPath of collectSourceFiles(rootDir)) {
    const source = fs.readFileSync(path.join(rootDir, relPath), "utf8");
    hits.push(...scanSource(relPath, source));
  }
  return hits.sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
  );
}

function main(): void {
  try {
    const rootDir = process.cwd();
    const fileCount = collectSourceFiles(rootDir).length;
    const hits = scanOrgScope(rootDir);
    const baseline = loadBaseline(rootDir);
    const extension = loadExtensionBaseline(rootDir);
    const { blocking, acknowledged, stale } = evaluate(hits, baseline, extension);

    console.log(`Scanned ${fileCount} file(s)`);
    for (const hit of acknowledged) {
      console.log(`KNOWN ${hit.file}:${hit.line} [${hit.table}]`);
    }
    for (const hit of blocking) {
      console.error(`${hit.file}:${hit.line} [${hit.table}] ${hit.text}`);
    }
    for (const file of stale) {
      console.error(`STALE: remove ${file} from ${BASELINE_PATH}`);
    }
    if (blocking.length > 0) {
      console.error(
        "Interpolate orgSql from src/lib/data/project-scope.ts, or name " +
          "<alias>.org_id; never add the file to the baseline. Examples: " +
          "`findScopedRfq` in src/lib/quotes/queries.ts, `getOwnedSimulationRow` " +
          "in src/lib/hybrid-calculator/queries.ts.",
      );
    }
    process.exit(blocking.length + stale.length > 0 ? 1 : 0);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}

// Only run main() on direct invocation so tests can import the scanner without
// triggering process.exit.
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main();
}
