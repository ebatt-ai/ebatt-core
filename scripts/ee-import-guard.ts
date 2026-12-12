#!/usr/bin/env node
/**
 * EBATT-915: import guard for the `ee/` commercial-tree boundary.
 *
 * The core must compile with `ee/` absent, so every `src/` import that resolves into the
 * repository's `ee/` tree is a violation unless it is one of the two sanctioned seam entry
 * points. This guard resolves import/export specifiers with the TypeScript compiler API
 * instead of grepping text, so the licence pages and other prose that legitimately name `ee/`
 * are never hits.
 *
 * Amendment A1 (binding): a resolved target under `<root>/ee/` is a hit whether or not the
 * file exists. The normalized path alone decides; the guard never probes the filesystem for a
 * `.ts`/`.tsx`/`index` candidate.
 *
 * Exit codes: 0 clean, 1 at least one violation, 2 the scan itself failed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";

export const SRC_ROOT = "src";

/** The two seam entry points are the only `src/` files allowed to name an `ee/` specifier. */
export const ALLOWED_BRIDGE_FILES: ReadonlySet<string> = new Set([
  "src/lib/ee-bridge/quotes.ts",
  "src/lib/ee-bridge/accepted-quote-pdf.ts",
]);

interface ImportSpecifier {
  specifier: string;
  line: number;
}

/** Recursively list `.ts`/`.tsx` files under `dir`, sorted for deterministic output. */
function walk(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      found.push(...walk(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      found.push(full);
    }
  }
  return found.sort();
}

/** `true` when `node` is a string literal (the only specifier shape the guard accepts). */
function isStringLiteral(node: ts.Node): node is ts.StringLiteral {
  return ts.isStringLiteral(node);
}

/** Every import/export/dynamic-import/require specifier in one source file, with 1-based lines. */
function importSpecifiers(file: string): ImportSpecifier[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf-8"),
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: ImportSpecifier[] = [];
  const lineOf = (node: ts.Node): number =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && isStringLiteral(node.moduleSpecifier)) {
      found.push({ specifier: node.moduleSpecifier.text, line: lineOf(node) });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      isStringLiteral(node.moduleSpecifier)
    ) {
      found.push({ specifier: node.moduleSpecifier.text, line: lineOf(node) });
    } else if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire =
        ts.isIdentifier(node.expression) && node.expression.text === "require";
      if (
        (isDynamicImport || isRequire) &&
        node.arguments.length === 1 &&
        first !== undefined &&
        isStringLiteral(first)
      ) {
        found.push({ specifier: first.text, line: lineOf(node) });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return found;
}

/** True when the specifier resolves to `<root>/ee` or a path under it (exists or not, per A1). */
function resolvesIntoEe(importer: string, specifier: string, root: string): boolean {
  let target: string;
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    target = path.resolve(path.dirname(importer), specifier);
  } else if (specifier.startsWith("@/")) {
    target = path.resolve(root, SRC_ROOT, specifier.slice(2));
  } else {
    // A package name cannot be this repository's `ee/` tree.
    return false;
  }

  const eeDir = path.resolve(root, "ee");
  const relative = path.relative(eeDir, path.normalize(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * Every `src/` file (excluding the two bridge entry points) whose specifier resolves under
 * `<root>/ee/`. The hit string is `<repo-relative file>:<line>: <specifier>`.
 */
export function findEeImports(root: string): string[] {
  const hits: string[] = [];
  for (const file of walk(path.join(root, SRC_ROOT))) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (ALLOWED_BRIDGE_FILES.has(relative)) continue;
    for (const { specifier, line } of importSpecifiers(file)) {
      if (resolvesIntoEe(file, specifier, root)) {
        hits.push(`${relative}:${line}: ${specifier}`);
      }
    }
  }
  return hits;
}

/** CLI check: print one FAIL per hit, or a PASS line; return 0/1, or 2 when the scan throws. */
export function runGuard(root: string): number {
  let hits: string[];
  try {
    hits = findEeImports(root);
  } catch (error) {
    console.error(`ee-import-guard: scan failed: ${(error as Error).message}`);
    return 2;
  }
  if (hits.length === 0) {
    console.log("PASS: no src/ -> ee/ import outside the two bridge entry points.");
    return 0;
  }
  for (const hit of hits) console.error(`FAIL ${hit}`);
  console.error(`ee-import-guard: ${hits.length} violation(s). Route the import through src/lib/ee-bridge/.`);
  return 1;
}

// Only run the CLI on direct invocation so tests can import the scanner without exiting.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(runGuard(process.cwd()));
}
