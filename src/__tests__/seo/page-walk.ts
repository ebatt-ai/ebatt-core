/**
 * EBATT-998 Sprint 2 §13.2 (reviewer M1): the one page walk both registry suites share.
 *
 * Test helper only: the file name does not match vitest's `*.test.ts` pattern, so the runner does
 * not collect it as a suite. The bodies moved here verbatim from `route-registry-walk.test.ts`
 * (whose 240-character NOINDEX window is the one the spec §4.6 pins); the assertions stay in the
 * two suites. `metadata-walk.test.ts` is SA_1's separate suite with its own 160-character window
 * and EXEMPT map, and deliberately does not use this helper.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export const APP = join(process.cwd(), "src/app");

/** A noindex page names the rule in its metadata object or passes it to the helper. */
export const NOINDEX =
  /robots:\s*\{[\s\S]{0,240}?index:\s*false|pageMetadata\([\s\S]{0,240}?index:\s*false/;

/** SA_1's five never-render pages, proven by their own source. */
export const NEVER_RENDER: ReadonlySet<string> = new Set([
  "dev/ui/page.tsx",
  "dev/golden-scene/page.tsx",
  "room-layout-3d/page.tsx",
  "room-layout/page.tsx",
  "h2-zones/page.tsx",
]);

export const NEVER_RENDERS = /\b(redirect|notFound)\(/;

/** Every page.tsx under `dir`, sorted, relative to APP. */
export function pageFiles(dir: string = APP): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...pageFiles(full));
    else if (entry.name === "page.tsx") found.push(relative(APP, full));
  }
  return found.sort();
}

/** "page.tsx" -> "/"; "tools/page.tsx" -> "/tools". */
export function routeOf(file: string): string {
  const dir = file.endsWith("/page.tsx") ? file.slice(0, -"/page.tsx".length) : "";
  return dir === "" ? "/" : `/${dir}`;
}

/** The page file that renders `path`: "/" -> "page.tsx", "/tools" -> "tools/page.tsx". */
export function pageFileForRoute(path: string): string {
  return path === "/" ? "page.tsx" : `${path.slice(1)}/page.tsx`;
}

/** The page file's source, read from APP. */
export function sourceFor(file: string): string {
  return readFileSync(join(APP, file), "utf8");
}
