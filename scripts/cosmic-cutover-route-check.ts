#!/usr/bin/env node
/**
 * cosmic-cutover-route-check.ts
 *
 * Pre-cutover route crawler for EBATT-COSMIC-007 Sprint 2 (R5 / PAL-MCP BLOCKER-3).
 *
 * Globs src/app/**\/page.tsx, derives URL paths, fetches each on --base-url with
 * ui=cosmic cookie set via Playwright Chromium headless, and asserts:
 *   - No console errors (filtered to same-origin)
 *   - No HTTP 5xx response
 *   - No "Application error" / "Internal Server Error" in response HTML
 *   - No scaffold marker in rendered HTML (Tier 2 of EBATT-COSMIC-008A-3) —
 *     greps page.content() against the SCAFFOLD_MARKERS set shared with the
 *     Tier-1 static guard (scripts/cosmic-scaffold-guard.ts), so a scaffold that
 *     reaches the DOM via data rather than source is caught here too (#236/#237).
 *
 * Tiering: this rendered-HTML marker check is defense-in-depth that runs only
 * where a live preview + Playwright browser exist (manual / pre-cutover smoke).
 * The BLOCKING CI gate is the dependency-free static guard
 * `npm run guard:scaffold`.
 *
 * HALT-gate: before ANY DEFAULT_FLAG flip or per-component cosmic enablement
 * (e.g. removing a FORCE_LEGACY pin), the mandatory interactive smoke in
 * docs/plans/COSMIC-008A-smoke-halt-gate.md MUST be performed, and this crawler
 * MUST be run against a live preview with ui=cosmic and attached as evidence.
 *
 * Emits docs/plans/COSMIC-007-route-check-{YYYY-MM-DD}.json.
 * Exits 0 on all-green, 1 on any failure.
 *
 * Usage:
 *   npx tsx scripts/cosmic-cutover-route-check.ts --base-url=https://preview.ebatt.ai
 *   npx tsx scripts/cosmic-cutover-route-check.ts --base-url=http://localhost:3000
 *
 * Optional flags:
 *   --ui=cosmic            (default: cosmic)
 *   --out=<path>           (default: docs/plans/COSMIC-007-route-check-{date}.json)
 *   --sample-id=<param>=<value>  override for dynamic [param] segments (repeatable)
 *                          e.g. --sample-id=id=abc123 --sample-id=packageId=pkg-1
 *
 * Dynamic route segments default to the literal string "sample-id" unless overridden.
 *
 * Routes skipped (out of smoke scope):
 *   manufacturer/**, admin-13/**, api/**, dev/**, purchase/**, auth/**, expert-queue,
 *   offline, room-layout-3d
 */

import { chromium } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
// Single source of truth for scaffold markers, shared with the Tier-1 static
// guard so the two tiers cannot drift (FR-guard-2 / Risk X1). The guard module
// is Playwright-free, so importing this constant pulls no browser.
import { SCAFFOLD_MARKERS } from "./cosmic-scaffold-guard";

// ---------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------

function parseArgs(argv: string[]): {
  baseUrl: string;
  uiCookie: string;
  outPath: string;
  sampleIds: Record<string, string>;
} {
  const args = argv.slice(2);
  let baseUrl = "";
  let uiCookie = "cosmic";
  let outPath = "";
  const sampleIds: Record<string, string> = {};

  for (const arg of args) {
    if (arg.startsWith("--base-url=")) baseUrl = arg.slice("--base-url=".length);
    else if (arg.startsWith("--ui=")) uiCookie = arg.slice("--ui=".length);
    else if (arg.startsWith("--out=")) outPath = arg.slice("--out=".length);
    else if (arg.startsWith("--sample-id=")) {
      const pair = arg.slice("--sample-id=".length);
      const eq = pair.indexOf("=");
      if (eq > 0) {
        sampleIds[pair.slice(0, eq)] = pair.slice(eq + 1);
      } else {
        sampleIds[pair] = "sample-id";
      }
    }
  }

  if (!baseUrl) {
    console.error("ERROR: --base-url is required.");
    console.error(
      "  Example: npx tsx scripts/cosmic-cutover-route-check.ts --base-url=http://localhost:3000"
    );
    process.exit(1);
  }

  const today = new Date().toISOString().slice(0, 10);
  if (!outPath)
    outPath = `docs/plans/COSMIC-007-route-check-${today}.json`;

  return { baseUrl: baseUrl.replace(/\/$/, ""), uiCookie, outPath, sampleIds };
}

// ---------------------------------------------------------------------------
// Route enumeration
// ---------------------------------------------------------------------------

const SKIP_PREFIXES = [
  "manufacturer/",
  "admin-13/",
  "api/",
  "dev/",
  "purchase/",
  "auth/",
];
const SKIP_EXACT = new Set(["expert-queue", "offline", "room-layout-3d"]);

function findPageFiles(appDir: string): string[] {
  const results: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "page.tsx") results.push(full);
    }
  }
  walk(appDir);
  return results;
}

function pageFileToRoute(
  pageFile: string,
  appDir: string,
  sampleIds: Record<string, string>
): string | null {
  // e.g. src/app/projects/[id]/page.tsx -> /projects/[id] -> /projects/sample-id
  const rel = path.relative(appDir, pageFile); // e.g. "projects/[id]/page.tsx"
  // strip /page.tsx suffix
  const withoutPage = rel.replace(/[/\\]page\.tsx$/, "");
  // Root page
  const routePath = withoutPage === "" ? "/" : `/${withoutPage.replace(/\\/g, "/")}`;

  // Skip route groups (Next.js parenthesised segments)
  if (/\([^)]+\)/.test(routePath)) return null;

  // Skip out-of-scope prefixes
  const stripped = routePath.replace(/^\//, "");
  for (const prefix of SKIP_PREFIXES) {
    if (stripped.startsWith(prefix) || stripped === prefix.replace(/\/$/, ""))
      return null;
  }
  if (SKIP_EXACT.has(stripped)) return null;

  // Substitute dynamic segments [param] with sampleIds or "sample-id"
  const resolved = routePath.replace(/\[([^\]]+)\]/g, (_m, param) => {
    return sampleIds[param] ?? "sample-id";
  });

  return resolved;
}

// ---------------------------------------------------------------------------
// Route check result type
// ---------------------------------------------------------------------------

interface RouteResult {
  route: string;
  url: string;
  status: number | null;
  consoleErrors: string[];
  pageErrors: string[];
  htmlErrorMatch: boolean;
  scaffoldMarker: string | null;
  green: boolean;
  notes: string[];
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const { baseUrl, uiCookie, outPath, sampleIds } = parseArgs(process.argv);

  const appDir = path.resolve("src/app");
  const pageFiles = findPageFiles(appDir);
  const routes: string[] = [];

  for (const file of pageFiles) {
    const route = pageFileToRoute(file, appDir, sampleIds);
    if (route !== null && !routes.includes(route)) routes.push(route);
  }

  routes.sort();

  console.log(`\nCosmic cutover route check — ${new Date().toISOString()}`);
  console.log(`Base URL : ${baseUrl}`);
  console.log(`Cookie   : ui=${uiCookie}`);
  console.log(`Routes   : ${routes.length}`);
  console.log(`Output   : ${outPath}\n`);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    extraHTTPHeaders: { Cookie: `ui=${uiCookie}` },
    ignoreHTTPSErrors: true,
  });

  const results: RouteResult[] = [];

  for (const route of routes) {
    const url = `${baseUrl}${route}`;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        // Filter to same-origin errors only (avoids false positives from analytics)
        const loc = msg.location();
        const isExternal =
          loc?.url &&
          !loc.url.startsWith(baseUrl) &&
          !loc.url.startsWith("data:") &&
          !loc.url.startsWith("blob:");
        if (!isExternal) {
          consoleErrors.push(`[console.error] ${msg.text()}`);
        }
      }
    });

    page.on("pageerror", (err) => {
      pageErrors.push(`[pageerror] ${err.message}`);
    });

    let status: number | null = null;
    let htmlErrorMatch = false;
    let scaffoldMarker: string | null = null;
    const notes: string[] = [];

    try {
      const response = await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: 20000,
      });
      status = response?.status() ?? null;

      if (status !== null && status >= 500) {
        notes.push(`HTTP ${status}`);
      }

      const html = await page.content();
      if (/Application error|Internal Server Error/i.test(html)) {
        htmlErrorMatch = true;
        notes.push("HTML contains Application error / Internal Server Error");
      }

      // Tier 2 (EBATT-COSMIC-008A-3): a scaffold component can render as a
      // green 200 (#236/#237). Grep the rendered HTML for the shared marker set.
      const markerHit = html.match(SCAFFOLD_MARKERS);
      if (markerHit) {
        scaffoldMarker = markerHit[0];
        notes.push(`Scaffold marker in rendered HTML: ${scaffoldMarker}`);
      }
    } catch (err: unknown) {
      notes.push(
        `Navigation error: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    await page.close();

    const is5xx = status !== null && status >= 500;
    const green =
      !is5xx &&
      !htmlErrorMatch &&
      scaffoldMarker === null &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0;

    const result: RouteResult = {
      route,
      url,
      status,
      consoleErrors,
      pageErrors,
      htmlErrorMatch,
      scaffoldMarker,
      green,
      notes,
    };
    results.push(result);

    const icon = green ? "✓" : "✗";
    const statusStr = status !== null ? String(status) : "ERR";
    console.log(
      `  ${icon} ${route.padEnd(50)} [${statusStr}]${notes.length ? " — " + notes.join("; ") : ""}`
    );
  }

  await context.close();
  await browser.close();

  const greenCount = results.filter((r) => r.green).length;
  const redCount = results.length - greenCount;

  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    uiCookie,
    summary: {
      total: results.length,
      green: greenCount,
      red: redCount,
      allGreen: redCount === 0,
    },
    results,
  };

  // Ensure output directory exists
  const outDir = path.dirname(outPath);
  if (outDir && !fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

  console.log(
    `\n${routes.length} routes checked — ${greenCount} green, ${redCount} red`
  );
  console.log(`Report: ${outPath}`);

  if (redCount > 0) {
    console.error(
      `\nFAIL: ${redCount} route(s) did not pass the cosmic smoke check.`
    );
    console.error(
      "Sprint 2 cannot merge until all routes are green. See report for details."
    );
    process.exit(1);
  } else {
    console.log("\nPASS: All routes green.");
    process.exit(0);
  }
}

main().catch((err) => {
  console.error("Unhandled error:", err);
  process.exit(1);
});
