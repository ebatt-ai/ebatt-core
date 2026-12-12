#!/usr/bin/env node
/**
 * worker-constraint-guard.ts
 *
 * Static guard that fails the build when a CloudFlare Workers server-side
 * surface imports or calls a Node-only / non-Workers API. It is the
 * deterministic check that would have caught the Design Studio drawings-500
 * bug (#304) with ZERO test authoring: the route
 * `src/app/api/v1/projects/[id]/drawings/route.ts` rendered PDFs server-side
 * via `renderToBuffer` from `@react-pdf/renderer`, which cannot run on Workers
 * (`.claude/rules/project-stack.md` — "PDF generation: Client-side only";
 * "Node.js builtins NOT available"). It passed every vitest mock and shipped a
 * green build, then returned HTTP 500 on the live Worker for any real payload.
 *
 * Scope (the server-side Worker surface):
 *   - every `route.ts` / `middleware.ts` under `src/app/**` (Worker request
 *     handlers), and `src/middleware.ts`,
 *   - every module that declares `import 'server-only'` (runs only on the
 *     Worker server),
 *   - every App Router server component / metadata route under `src/app/**`
 *     (`page`, `layout`, `template`, `default`, `not-found`, `loading`,
 *     `opengraph-image`, `twitter-image`, `icon`, `apple-icon`, `sitemap`,
 *     `robots`, `manifest`) unless its first statement is a `"use client"`
 *     directive. `error` / `global-error` are excluded: Next.js requires them
 *     to be client components.
 *
 * Forbidden in that scope:
 *   - `renderToBuffer` from `@react-pdf/renderer` (server-side PDF render) —
 *     import or call,
 *   - `pdf(...)` calls and `renderToStream` from `@react-pdf/renderer` — both
 *     abort on Workers,
 *   - a dynamic `import("@react-pdf/renderer")` — a server-side dynamic import
 *     exists only to render,
 *   - imports of `@/lib/packages/producer-dispatch`, which renders with
 *     `pdf()`,
 *   - imports of the Node builtins `fs`, `path`, `os`, `child_process`
 *     (bare or `node:`-prefixed), which are unavailable even with
 *     `nodejs_compat`.
 *
 * The four @react-pdf rules exist because the renderer compiles WebAssembly at
 * runtime, which Workers forbid (#1834). The guard does not follow imports, so
 * a lib module that is not `server-only` is not covered — the two #1834 lib
 * sites were of that kind.
 *
 * NOT forbidden: `node:crypto`, `node:buffer`, etc. (available on Workers via
 * WebCrypto / nodejs_compat) — only the four builtins named in the stack rule.
 *
 * Playwright-free and server-free, so `npm run guard:worker` runs in CI in
 * milliseconds. Exits non-zero with file:line per hit so failures are
 * actionable.
 *
 * Usage:
 *   npm run guard:worker
 *   npx tsx scripts/worker-constraint-guard.ts
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** Root of the tree scanned for server-side surfaces. */
export const GUARD_ROOT = "src" as const;

/** A forbidden pattern, matched per line, with an actionable remedy. */
export interface ForbiddenRule {
  id: string;
  /** Matches a single source line. */
  pattern: RegExp;
  why: string;
}

/**
 * Forbidden Node-only / non-Workers usages. Patterns target real *usage*
 * (import / require / call), not prose, so a comment mentioning the API does
 * not false-positive.
 */
export const FORBIDDEN_RULES: readonly ForbiddenRule[] = [
  {
    id: "react-pdf-server-render-import",
    pattern: /\bimport\b[^\n]*\brenderToBuffer\b/,
    why: "`renderToBuffer` (@react-pdf/renderer) renders PDFs server-side, which cannot run on CloudFlare Workers (drawings-500, #304). Render client-side: dynamic(() => import('@react-pdf/renderer'), { ssr: false }) + PDFDownloadLink.",
  },
  {
    id: "react-pdf-server-render-call",
    pattern: /\brenderToBuffer\s*\(/,
    why: "`renderToBuffer(...)` runs @react-pdf server-side and 500s on Workers (drawings-500, #304). Move the render to the browser.",
  },
  {
    id: "node-builtin-import",
    pattern: /\bfrom\s*['"](?:node:)?(?:fs|path|os|child_process)['"]/,
    why: "Node builtins (fs/path/os/child_process) are unavailable on Workers even with nodejs_compat (.claude/rules/project-stack.md). Use Workers APIs / R2 / KV.",
  },
  {
    id: "node-builtin-require",
    pattern: /\brequire\(\s*['"](?:node:)?(?:fs|path|os|child_process)['"]\s*\)/,
    why: "Node builtins (fs/path/os/child_process) are unavailable on Workers (.claude/rules/project-stack.md). Use Workers APIs / R2 / KV.",
  },
  {
    id: "react-pdf-server-pdf-call",
    pattern: /\bpdf\s*\(/,
    why: "`pdf(...)` (@react-pdf/renderer) compiles WebAssembly at runtime, which Workers forbid (#1834). Render in the browser and upload the bytes.",
  },
  {
    id: "react-pdf-server-stream",
    pattern: /\brenderToStream\b/,
    why: "`renderToStream` runs @react-pdf server-side and aborts on Workers (#1834). Render in the browser.",
  },
  {
    id: "react-pdf-dynamic-import",
    pattern: /\bimport\s*\(\s*['"]@react-pdf\/renderer['"]\s*\)/,
    why: "A server-side dynamic import of @react-pdf/renderer exists only to render, which aborts on Workers (#1834). Move the import to a client module.",
  },
  {
    id: "react-pdf-producer-import",
    pattern: /['"]@\/lib\/packages\/producer-dispatch['"]/,
    why: "producer-dispatch renders with @react-pdf `pdf()`; a server surface importing it renders on the Worker (#1834). Render in the browser.",
  },
];

export interface ConstraintHit {
  file: string;
  line: number;
  rule: string;
  why: string;
  text: string;
}

/**
 * Pre-existing violations acknowledged as known debt, each with a tracking
 * issue. Hits in these files are reported as KNOWN (non-blocking) so the guard
 * can land green and block NEW violations immediately, while the baseline is
 * burned down. This list must only ever SHRINK — do not add new entries to
 * silence a fresh violation; fix the code instead.
 *
 * Baseline fully burned down (EBATT-269): the expert-queue reply route's
 * server-side renderToBuffer was moved to the browser, so this list is now
 * empty. No acknowledged debt remains.
 *
 * NOTE: src/app/api/v1/projects/[id]/drawings/route.ts is deliberately NOT
 * listed — it is actively fixed client-side by EBATT-257 (#304); this guard must
 * stay red on main until that merges, which is the intended merge-gate.
 */
export const ACKNOWLEDGED_FILES: readonly string[] = [];

/** True for comment-only lines, so prose mentioning a forbidden API does not
 * false-positive (e.g. a JSDoc line or a "// don't use renderToBuffer" note). */
function isCommentLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
}

function walk(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      results.push(...walk(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const TEST_FILE = /\.(test|spec)\.tsx?$/;

/** App Router server components + metadata routes: they run on the Worker like
 * route.ts. `(?:.*\/)?` also matches root-level src/app/page.tsx etc.
 * error / global-error are excluded — Next.js requires them to be client components. */
const APP_ROUTER_SERVER_FILE =
  /(^|\/)src\/app\/(?:.*\/)?(?:page|layout|template|default|not-found|loading|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.tsx?$/;

/** A "use client" / 'use client' directive as the FIRST statement: only an
 * optional BOM, whitespace, // line comments and block comments may precede it.
 * Anchored at ^ with no `m` flag, so a later directive or one quoted inside a
 * comment does not match. A block comment ends at its FIRST `*\/` (body is
 * `[^*]` or a `*` not followed by `/`), so it cannot span code to reach a later
 * comment and a directive after it. A `//` comment must run to end of line
 * (`(?=\n|$)`), so a `////` banner cannot be re-split into many shorter
 * comments; without that lookahead a non-matching file backtracks ~2^k over k
 * slash pairs (#1294 review). With it, and `\s` rather than `\s+`, each
 * prologue alternative consumes a fixed span and the loop stays linear. */
const LEADING_USE_CLIENT =
  /^\uFEFF?(?:\s|\/\/[^\n]*(?=\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/)*(['"])use client\1[ \t]*(?:;|\r?\n|$)/;

/** The pre-#1294 surface: app route/middleware handlers, src/middleware, and
 * modules that opt into server-only execution. Test files are excluded. */
function isLegacyServerSurface(relPath: string, content: string): boolean {
  if (TEST_FILE.test(relPath)) return false;
  if (/(^|\/)src\/app\/.*\/(route|middleware)\.tsx?$/.test(relPath)) return true;
  if (/(^|\/)src\/middleware\.tsx?$/.test(relPath)) return true;
  if (/import\s+['"]server-only['"]/.test(content)) return true;
  return false;
}

/** True for an App Router server component / metadata route (not "use client"). */
export function isAppRouterServerComponent(relPath: string, content: string): boolean {
  return APP_ROUTER_SERVER_FILE.test(relPath) && !LEADING_USE_CLIENT.test(content);
}

/**
 * A file is a Worker server-side surface if it is an app route/middleware
 * handler, opts into server-only execution, or is an App Router server
 * component / metadata route. Test files are excluded (they run under
 * vitest/node, not on the Worker).
 */
export function isServerSurface(relPath: string, content: string): boolean {
  if (isLegacyServerSurface(relPath, content)) return true;
  return !TEST_FILE.test(relPath) && isAppRouterServerComponent(relPath, content);
}

/** Server-side source files under rootDir, as [relPath, content] pairs. */
function readServerSurfaces(rootDir: string): Array<[string, string]> {
  const surfaces: Array<[string, string]> = [];
  for (const file of walk(path.resolve(rootDir, GUARD_ROOT))) {
    let content: string;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const rel = path.relative(rootDir, file);
    if (isServerSurface(rel, content)) surfaces.push([rel, content]);
  }
  return surfaces;
}

/**
 * Count the scanned surfaces: `legacy` is what the guard scanned before #1294
 * (route/middleware/server-only); `appRouter` is the App Router server
 * components / metadata routes that only the #1294 rule brings into scope.
 */
export function countServerSurfaces(
  rootDir: string = process.cwd(),
): { legacy: number; appRouter: number } {
  const counts = { legacy: 0, appRouter: 0 };
  for (const [rel, content] of readServerSurfaces(rootDir)) {
    if (isLegacyServerSurface(rel, content)) counts.legacy++;
    else counts.appRouter++;
  }
  return counts;
}

/**
 * Scan the server-side surface for forbidden Node-only usages. Reads source
 * only — never writes. Returns every hit as file:line so failures are
 * actionable.
 */
export function scanWorkerConstraints(
  rootDir: string = process.cwd(),
): ConstraintHit[] {
  const hits: ConstraintHit[] = [];
  for (const [rel, content] of readServerSurfaces(rootDir)) {
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (isCommentLine(lines[i])) continue;
      for (const rule of FORBIDDEN_RULES) {
        if (rule.pattern.test(lines[i])) {
          hits.push({
            file: rel,
            line: i + 1,
            rule: rule.id,
            why: rule.why,
            text: lines[i].trim(),
          });
        }
      }
    }
  }
  return hits;
}

function main(): void {
  const hits = scanWorkerConstraints();
  const acknowledged = hits.filter((h) => ACKNOWLEDGED_FILES.includes(h.file));
  const blocking = hits.filter((h) => !ACKNOWLEDGED_FILES.includes(h.file));
  const { legacy, appRouter } = countServerSurfaces();
  console.log(
    `Scanned ${legacy + appRouter} server surface(s): ${legacy} route/middleware/server-only ` +
      `+ ${appRouter} App Router server component/metadata route(s).`,
  );

  if (acknowledged.length > 0) {
    console.warn(
      `KNOWN: ${acknowledged.length} acknowledged baseline violation(s) ` +
        "(tracked, non-blocking — see ACKNOWLEDGED_FILES):",
    );
    for (const hit of acknowledged) {
      console.warn(`  ${hit.file}:${hit.line} [${hit.rule}]`);
    }
  }

  if (blocking.length === 0) {
    console.log(
      "PASS: no NEW Node-only / non-Workers API usage in server-side route / " +
        "middleware / server component / server-only modules.",
    );
    process.exit(0);
  }

  console.error(
    `FAIL: ${blocking.length} Worker-constraint violation(s) in server-side source.`,
  );
  for (const hit of blocking) {
    console.error(`  ${hit.file}:${hit.line} [${hit.rule}]  ${hit.text}`);
    console.error(`    → ${hit.why}`);
  }
  console.error(
    "\nThese APIs cannot run on CloudFlare Workers and will 500 at runtime " +
      "even though the build and vitest mocks pass. Fix before merging.",
  );
  process.exit(1);
}

// Only run main() on direct invocation so tests can import the scanner without
// triggering process.exit.
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main();
}
