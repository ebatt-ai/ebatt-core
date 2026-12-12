/**
 * #635 guard: the build must never fetch a font at build time.
 *
 * `src/app/layout.tsx` used to load Newsreader and JetBrains Mono through
 * `next/font/google`, which resolves against `fonts.gstatic.com` during
 * `opennextjs-cloudflare build`. On 2026-08-12 that fetch blipped, the Next
 * build failed outright, and the browser suite reported 74 `ECONNREFUSED`
 * rows across specs that never touch a font — an infrastructure outage wearing
 * a product failure's costume (run 31550862202). The same blip on
 * `e2e-runtime-acceptance` would red the REQUIRED `ebatt-269-runtime` context
 * and stall every merge.
 *
 * The fix vendors both latin-subset variable faces and switches to
 * `next/font/local`. This guard pins the three properties that make the build
 * hermetic, so a later edit cannot quietly reintroduce the network dependency:
 *
 *   1. no `next/font/google` import anywhere under `src/`
 *   2. both vendored `.woff2` files are present and non-empty
 *   3. the CSS custom properties downstream depends on are unchanged
 *      (`--font-display`, `--font-mono`) — see `tailwind.config.ts:56-65`
 *
 * Static-source only: `readFileSync` + regex, no network — the same convention
 * as the guards in `src/__tests__/scripts/`.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const LAYOUT = join(ROOT, "src", "app", "layout.tsx");
const FONTS_DIR = join(ROOT, "src", "app", "fonts");
const VENDORED = ["Newsreader-latin.woff2", "JetBrainsMono-latin.woff2"];
/** This guard names the forbidden specifier in its own prose; skip itself. */
const SELF = join("src", "__tests__", "app", "font-hermeticity-guard.test.ts");

/** Every `.ts`/`.tsx` under `src/`, repo-relative. Plain fs — no git, so a
 *  missing binary or a non-repo checkout cannot make this pass vacuously. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(relative(ROOT, full));
  }
  return out;
}

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than silently passing on a renamed/removed file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

/** Strip block and `//` comments so prose describing the OLD import cannot false-match. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
}

const layoutCode = stripComments(readFileOrFail(LAYOUT, "src/app/layout.tsx"));

describe("#635 — font loading is hermetic", () => {
  it("loads both families from disk, not from next/font/google", () => {
    expect(
      layoutCode,
      "layout.tsx imports next/font/google again — that reintroduces a " +
        "build-time fetch of fonts.gstatic.com and can fail the required " +
        "ebatt-269-runtime gate on a CDN blip (#635)",
    ).not.toMatch(/next\/font\/google/);
    expect(layoutCode).toMatch(/from\s+["']next\/font\/local["']/);
  });

  it("keeps the google loader out of every module under src/", () => {
    // Swept repo-wide, because a second entrypoint would reopen the same hole.
    const files = sourceFiles(SRC);
    // Sanity floor: an empty sweep would make the assertion below vacuous.
    expect(files.length, "the src/ sweep found no TypeScript files").
      toBeGreaterThan(100);
    const hits = files.filter(
      (file) =>
        file !== SELF &&
        // Comments are stripped so prose EXPLAINING why the loader was dropped
        // — as layout.tsx now carries — is not mistaken for a live import.
        stripComments(readFileSync(join(ROOT, file), "utf-8")).includes(
          "next/font/google",
        ),
    );
    expect(
      hits,
      `the google font loader is back in: ${hits.join(", ")} — vendor the ` +
        "face under src/app/fonts/ and use next/font/local instead (#635)",
    ).toEqual([]);
  });

  it("ships both vendored woff2 files", () => {
    for (const file of VENDORED) {
      const path = join(FONTS_DIR, file);
      expect(existsSync(path), `${file} is missing (${path})`).toBe(true);
      expect(
        statSync(path).size,
        `${file} is empty — an LFS pointer or a truncated download would ` +
          "build fine and render nothing",
      ).toBeGreaterThan(1024);
      // Guards against a text placeholder being committed in a binary's place.
      const magic = readFileSync(path).subarray(0, 4).toString("latin1");
      expect(magic, `${file} is not a woff2 payload (magic ${magic})`).toBe(
        "wOF2",
      );
      // Referenced by layout.tsx, so a rename cannot orphan the file.
      expect(layoutCode).toContain(`./fonts/${file}`);
    }
  });

  it("preserves the CSS custom properties downstream reads", () => {
    // tailwind.config.ts maps these to `font-display` / `font-mono`; renaming
    // either silently drops the webfont and falls through to Georgia/monospace.
    expect(layoutCode).toMatch(/variable:\s*["']--font-display["']/);
    expect(layoutCode).toMatch(/variable:\s*["']--font-mono["']/);
    const tailwind = readFileOrFail(
      join(ROOT, "tailwind.config.ts"),
      "tailwind.config.ts",
    );
    expect(tailwind).toContain("var(--font-display)");
    expect(tailwind).toContain("var(--font-mono)");
  });

  it("keeps `display: swap` on both faces", () => {
    // Dropping swap reintroduces a FOIT; both loaders had it before the change.
    const swaps = layoutCode.match(/display:\s*["']swap["']/g) ?? [];
    expect(
      swaps,
      "expected `display: \"swap\"` on both localFont() calls",
    ).toHaveLength(2);
  });
});
