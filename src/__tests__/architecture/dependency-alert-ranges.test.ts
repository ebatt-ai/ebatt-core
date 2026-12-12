import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

// EBATT-746 (a9g-deps D4): Dependabot alerts 152, 155 and 156 were closed by upgrading
// glob to 14 and minimatch to 11 in the root lockfile. glob 14 reaches
// @opennextjs/cloudflare only through the scoped package.json override, because its
// latest release (1.20.17) still declares glob ^13.0.6. These pins fail if a later
// install brings a vulnerable copy back or drops the override.

// EBATT-747 (a9g-deps D5): alerts 1 (GHSA-4r6h-8v6p-xvw6) and 2 (GHSA-5pgg-2g8v-p4x9) on xlsx
// are closed by installing 0.20.3 from the SheetJS tarball; these pins fail if an npm registry
// version (npm stopped at 0.18.5) or an in-range copy comes back.

const REPO_ROOT = path.resolve(__dirname, "../../..");

/** The only source npm may install xlsx from; SheetJS publishes past 0.18.5 nowhere else. */
const SHEETJS_TARBALL = "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz";

interface LockEntry {
  version?: string;
  resolved?: string;
}
type Triple = [number, number, number];

/** Parses "x.y.z" (pre-release suffix ignored) into numbers. */
function parse(version: string): Triple {
  const [a, b, c] = version.split(/[.-]/).map(Number);
  return [a, b, c];
}

/** True when version a < version b. */
function lt(a: string, b: string): boolean {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

/** Versions installed for one package name anywhere in the root lockfile. */
function installed(name: string): string[] {
  const lock = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package-lock.json"), "utf-8")) as {
    packages: Record<string, LockEntry>;
  };
  return Object.entries(lock.packages)
    .filter(([key, entry]) => key.split("node_modules/").pop() === name && entry.version)
    .map(([, entry]) => entry.version as string);
}

/** Lockfile entries for one package name anywhere in the root lockfile. */
function lockEntries(name: string): LockEntry[] {
  const lock = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package-lock.json"), "utf-8")) as {
    packages: Record<string, LockEntry>;
  };
  return Object.entries(lock.packages)
    .filter(([key]) => key.split("node_modules/").pop() === name)
    .map(([, entry]) => entry);
}

describe("glob and minimatch stay out of the advisory ranges (EBATT-746)", () => {
  it("should install glob, and only glob versions outside GHSA-5j98-mcp5-4vw2 and GHSA-3g3m-2fjr-6pw4", () => {
    const globs = installed("glob");
    expect(globs.length).toBeGreaterThan(0);
    for (const v of globs) {
      // alert 152: >= 10.2.0 < 10.5.0, >= 11.0.0 < 11.1.0; alert 155: >= 9.0.0 <= 14.0.1
      expect(lt(v, "9.0.0") || !lt(v, "14.0.2"), `glob ${v}`).toBe(true);
    }
  });

  it("should install no minimatch version inside GHSA-g3hv-75wg-m249", () => {
    const minimatches = installed("minimatch");
    expect(minimatches.length).toBeGreaterThan(0);
    for (const v of minimatches) {
      // alert 156: >= 7.0.0 < 11.0.1
      expect(lt(v, "7.0.0") || !lt(v, "11.0.1"), `minimatch ${v}`).toBe(true);
    }
  });

  it("should keep the scoped glob override and the existing overrides", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf-8")) as {
      overrides?: Record<string, unknown>;
    };
    const overrides = manifest.overrides ?? {};
    expect(overrides["@opennextjs/cloudflare"]).toEqual({ glob: "^14.0.6" });
    expect(overrides.sharp).toBe("^0.35.5");
    expect(overrides.next).toEqual({ postcss: "^8.5.23" });
  });
});

describe("xlsx comes from the SheetJS 0.20.3 tarball (EBATT-747)", () => {
  it("should install only xlsx 0.20.3, outside GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9", () => {
    const entries = lockEntries("xlsx");
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      const version = entry.version as string;
      expect(version).toBe("0.20.3");
      // alert 1: < 0.19.3; alert 2: < 0.20.2
      expect(!lt(version, "0.20.2"), `xlsx ${version}`).toBe(true);
      expect(entry.resolved).toBe(SHEETJS_TARBALL);
    }
  });

  it("should declare the tarball URL in devDependencies", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf-8")) as {
      devDependencies?: Record<string, string>;
    };
    expect(manifest.devDependencies?.xlsx).toBe(SHEETJS_TARBALL);
  });
});

// EBATT-748 (a9g-deps D6): alert 138 (GHSA-mrhx-c7xc-m3w5, zod < 4.6.6) is closed by installing
// zod 4.6.6; these pins fail if a 3.x or pre-4.6.6 copy comes back anywhere in the root tree.
describe("zod is outside GHSA-mrhx-c7xc-m3w5 (EBATT-748)", () => {
  it("should install exactly one zod, 4.6.6", () => {
    expect(installed("zod")).toEqual(["4.6.6"]);
  });

  it("should declare zod ^4.6.6 in dependencies", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf-8")) as {
      dependencies?: Record<string, string>;
    };
    expect(manifest.dependencies?.zod).toBe("^4.6.6");
  });
});
