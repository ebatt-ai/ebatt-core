/**
 * EBATT-995 §4.4 / A8: every page either calls pageMetadata() or declares its own noindex rule;
 * the five dev/redirect pages are exempt and their source proves they never render.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(process.cwd(), "src/app");
const EXEMPT = new Map<string, string>([
  ["dev/ui/page.tsx", "404 in production (EBATT-566)"],
  ["dev/golden-scene/page.tsx", "404 in production (EBATT-597)"],
  ["room-layout-3d/page.tsx", "redirect to /design-studio"],
  ["room-layout/page.tsx", "redirect to /design-studio"],
  ["h2-zones/page.tsx", "redirect to /design-studio"],
]);
const NOINDEX = /robots:\s*\{[\s\S]{0,160}?index:\s*false/;
/** A8: the exempt pages call redirect(`/design-studio${qs}`), which never contains "redirect()". */
const NEVER_RENDERS = /\b(redirect|notFound)\(/;

function pageFiles(dir: string = APP): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...pageFiles(full));
    else if (entry.name === "page.tsx") found.push(relative(APP, full));
  }
  return found.sort();
}

const FILES = pageFiles();
const source = (file: string): string => readFileSync(join(APP, file), "utf8");

describe("EBATT-995: every page declares one canonical or is noindex", () => {
  it("should find every page file (non-vacuous)", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(70);
  });

  it("should name only exemption files that exist", () => {
    expect([...EXEMPT.keys()].filter((file) => !FILES.includes(file))).toEqual([]);
  });

  it.each(FILES)("%s calls pageMetadata() or declares robots index:false", (file) => {
    const text = source(file);
    const ok = text.includes("pageMetadata({") || NOINDEX.test(text) || EXEMPT.has(file);
    expect(ok, `${file}: call pageMetadata() or set robots index: false, or justify an exemption`).toBe(true);
  });

  it.each([...EXEMPT.keys()])("%s proves it never renders", (file) => {
    expect(NEVER_RENDERS.test(source(file)), `${file}: expected redirect() or notFound()`).toBe(true);
  });
});
