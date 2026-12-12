import { describe, it, expect, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  SCAFFOLD_MARKERS,
  scanForMarkers,
} from "../../../scripts/cosmic-scaffold-guard";

// NFR-selftest-1: the guard must actually catch what it claims to. We scan temp
// fixture dirs with scanForMarkers (the same function main() uses) so the test
// exercises the real detection path without spawning a process.

const tmpDirs: string[] = [];

function makeFixtureDir(files: Record<string, string>): {
  root: string;
  scope: string;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scaffold-guard-"));
  tmpDirs.push(root);
  const scope = "src/components/tools";
  const scopeDir = path.join(root, scope);
  fs.mkdirSync(scopeDir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(scopeDir, name), content);
  }
  return { root, scope };
}

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("cosmic-scaffold-guard", () => {
  it("includes all five required scaffold markers (FR-guard-1)", () => {
    for (const marker of [
      "SCAFFOLD",
      "PHASE A",
      "PHASE B",
      "wire from",
      "Sprint 2A",
    ]) {
      expect(SCAFFOLD_MARKERS.test(marker)).toBe(true);
    }
  });

  it("is case-sensitive — legitimate lowercase prose is NOT a marker (Risk R1)", () => {
    // Mirrors the real comment at CosmicIEEE485SizingCalculator.tsx:71.
    expect(
      /SCAFFOLD|PHASE A|PHASE B|wire from|Sprint 2A/.test(
        "// Unused fields in this Sprint 1c-i scaffold are prefixed with _."
      )
    ).toBe(false);
  });

  it("reports an offending file:line when a marker is injected (exit 1 path)", () => {
    const { root, scope } = makeFixtureDir({
      "CleanCalculator.tsx": "export const x = 1;\n",
      "ScaffoldCalculator.tsx":
        "export const y = 2;\n// SPRINT 2A SCAFFOLD · PHASE B — form sections wire from Legacy\n",
    });

    const hits = scanForMarkers([scope], root);

    expect(hits.length).toBeGreaterThan(0);
    const offender = hits.find((h) =>
      h.file.endsWith("ScaffoldCalculator.tsx")
    );
    expect(offender).toBeDefined();
    expect(offender?.line).toBe(2);
    expect(offender?.marker).toBe("SCAFFOLD");
    // Clean file must not be flagged.
    expect(hits.some((h) => h.file.endsWith("CleanCalculator.tsx"))).toBe(false);
  });

  it("returns no hits on a clean fixture (exit 0 path)", () => {
    const { root, scope } = makeFixtureDir({
      "CleanCalculator.tsx":
        "export function calc() { return 42; }\n// Sprint 1c-i scaffold notes, lowercase\n",
    });

    expect(scanForMarkers([scope], root)).toEqual([]);
  });
});
