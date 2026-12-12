/**
 * Guard for the guard: proves scanTestPathImports actually detects a
 * production module importing from a `__tests__/` path, rather than passing
 * because it silently scanned nothing.
 *
 * Motivated by the fixture move — src/app/room-layout-3d/RoomLayout3DClient.tsx
 * imported its Demo Fixtures presets from src/lib/3d/__tests__/fixtures/, which
 * falsified "nothing under __tests__/ reaches the bundle", the rule used to
 * decide whether a merge needs a `wrangler deploy`.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  scanTestPathImports,
  TEST_PATH_IMPORT,
} from "../../../scripts/test-path-import-guard";

/** Build a throwaway tree shaped like the repo: <root>/src/<relPath> files. */
function withFixtureTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "test-path-import-guard-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, "src", rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return root;
}

describe("TEST_PATH_IMPORT", () => {
  it("matches every import form that pulls in a __tests__ path", () => {
    const offenders = [
      `import { data } from "@/lib/3d/__tests__/fixtures/optimal";`,
      `import { data } from '@/lib/3d/__tests__/fixtures/optimal';`,
      `import { data } from "../../3d/__tests__/fixtures/optimal";`,
      `const m = await import("@/lib/3d/__tests__/fixtures/optimal");`,
      `const m = require("@/lib/3d/__tests__/fixtures/optimal");`,
      `import "@/lib/3d/__tests__/side-effect";`,
    ];
    for (const line of offenders) {
      expect(TEST_PATH_IMPORT.test(line), line).toBe(true);
    }
  });

  it("does not match ordinary production imports", () => {
    const clean = [
      `import { data } from "@/lib/3d/fixtures/optimal";`,
      `import { data } from "../fixtures/optimal";`,
      `import { thing } from "@/lib/3d/battery-system-schema";`,
      `const label = "see the __tests__ directory";`,
    ];
    for (const line of clean) {
      expect(TEST_PATH_IMPORT.test(line), line).toBe(false);
    }
  });
});

describe("scanTestPathImports", () => {
  it("flags a production module importing from a __tests__ path", () => {
    const root = withFixtureTree({
      "app/thing/Client.tsx": `import { data } from "@/lib/3d/__tests__/fixtures/optimal";\nexport const x = data;\n`,
    });
    try {
      const hits = scanTestPathImports(root);
      expect(hits).toHaveLength(1);
      expect(hits[0].file).toBe(join("src", "app", "thing", "Client.tsx"));
      expect(hits[0].line).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes when the same module imports from a normal location", () => {
    const root = withFixtureTree({
      "app/thing/Client.tsx": `import { data } from "@/lib/3d/fixtures/optimal";\nexport const x = data;\n`,
    });
    try {
      expect(scanTestPathImports(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("ignores files inside __tests__ directories", () => {
    const root = withFixtureTree({
      "lib/3d/__tests__/thing.test.ts": `import { data } from "@/lib/3d/__tests__/fixtures/optimal";\n`,
    });
    try {
      expect(scanTestPathImports(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("ignores a stray colocated *.test.ts outside a __tests__ directory", () => {
    const root = withFixtureTree({
      "lib/3d/thing.test.ts": `import { data } from "@/lib/3d/__tests__/fixtures/optimal";\n`,
    });
    try {
      expect(scanTestPathImports(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("ignores comments that merely mention a __tests__ path", () => {
    const root = withFixtureTree({
      "lib/thing.ts": `// used to live at @/lib/3d/__tests__/fixtures/optimal\n/** from "@/lib/3d/__tests__/fixtures/optimal" */\nexport const x = 1;\n`,
    });
    try {
      expect(scanTestPathImports(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds nothing in the real repo — the rule holds with no exceptions", () => {
    expect(scanTestPathImports(process.cwd())).toEqual([]);
  });
});
