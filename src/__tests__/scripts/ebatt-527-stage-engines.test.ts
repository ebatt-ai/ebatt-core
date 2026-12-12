/**
 * EBATT-527 Sprint 3 — stage engines (`scripts/lib/stage-engines.ts`), spec cases 1–5.
 * Pure helpers only: no git history and no stage loading (the CI unit job is a shallow clone).
 * The loader itself is gated by the smoke `npx tsx scripts/lib/stage-engines.ts`.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it, expect } from "vitest";
import {
  MATERIALISED, STAGES, resolveStageSpecifier, rewriteStageImports, stageClosure, valueImportSpecifiers,
} from "../../../scripts/lib/stage-engines";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FROM = join(REPO, "src/lib/batteries");
const stub = (spec: string): string => `stub:${spec}`;
const url = (rel: string): string => pathToFileURL(join(REPO, rel)).href;

describe("EBATT-527 stage engines", () => {
  it("should leave MATERIALISED specifiers relative so the stage copy imports its own schemas and queries", () => {
    expect(MATERIALISED).toContain("queries");
    // EBATT-715 amendment A1: selection-schemas.ts value-imports ./schemas, so schemas is materialised too.
    expect(MATERIALISED).toContain("schemas");
    expect(resolveStageSpecifier("./selection-schemas", FROM, REPO, stub)).toBe("./selection-schemas");
    expect(resolveStageSpecifier("./queries", FROM, REPO, stub)).toBe("./queries");
    expect(resolveStageSpecifier("./schemas", FROM, REPO, stub)).toBe("./schemas");
    // EBATT-956 Sprint 1: every stage value-imports ./discharge-adequacy, and its live copy now
    // re-exports the extracted formatter, so the stage copy must stay at its own SHA.
    expect(MATERIALISED).toContain("discharge-adequacy");
    expect(resolveStageSpecifier("./discharge-adequacy", FROM, REPO, stub)).toBe("./discharge-adequacy");
    // EBATT-956 Sprint 2 edits ./selection-reasoning, which S6/S7 value-import, so it is
    // materialised too (present at S6/S7; absent and skipped at S0–S5).
    expect(MATERIALISED).toContain("selection-reasoning");
    expect(resolveStageSpecifier("./selection-reasoning", FROM, REPO, stub)).toBe("./selection-reasoning");
  });

  it("should resolve relative, @/ and bare specifiers the way the repo file would", () => {
    expect(resolveStageSpecifier("./capacity-basis", FROM, REPO, stub))
      .toBe(url("src/lib/batteries/capacity-basis.ts"));
    expect(resolveStageSpecifier("@/lib/calculations/shared/voltage-tables", FROM, REPO, stub))
      .toBe(url("src/lib/calculations/shared/voltage-tables.ts"));
    expect(resolveStageSpecifier("zod", FROM, REPO, stub)).toBe("stub:zod");
  });

  it("should throw when a relative specifier names no repo file", () => {
    expect(() => resolveStageSpecifier("./no-such-module", FROM, REPO, stub)).toThrow(/no-such-module/);
  });

  it("should rewrite single-line, multi-line and type imports alike, but not comments", () => {
    const source = [
      'import { getBatteries } from "./queries";',
      "import {\n  a,\n  b,\n} from \"./selection-reasoning\";",
      'import type { BatteryRow } from "./schemas";',
      'import { z } from "zod";',
      'import { DEFAULT_WEIGHTS } from "./selection-schemas";',
      '// rows come from "./discharge-adequacy" in production',
    ].join("\n");
    const out = rewriteStageImports(source, REPO, stub);
    expect(out).toContain('import { getBatteries } from "./queries";');
    // EBATT-956 Sprint 2: selection-reasoning is materialised, so its imports stay relative.
    expect(out).toContain('} from "./selection-reasoning";');
    // EBATT-715 A1: schemas is materialised, so even its type import stays relative.
    expect(out).toContain('import type { BatteryRow } from "./schemas";');
    expect(out).toContain('import { z } from "stub:zod";');
    expect(out).toContain('import { DEFAULT_WEIGHTS } from "./selection-schemas";');
    expect(out).toContain('// rows come from "./discharge-adequacy" in production');
  });

  it("should list value imports only, leaving out import type statements", () => {
    const source = [
      'import type { A } from "./a";',
      'import type {\n  C,\n} from "./c";',
      'import { a, type B } from "./b";',
      'import { z } from "zod";',
    ].join("\n");
    expect(valueImportSpecifiers(source)).toEqual(["./b", "zod"]);
  });

  it("should compute the live engine's closure without the materialised modules, following the extracted window and reasoning modules", () => {
    const sources = MATERIALISED.map((n) => readFileSync(join(FROM, `${n}.ts`), "utf8"));
    const closure = stageClosure(REPO, sources);
    expect(closure).toEqual(expect.arrayContaining([
      "src/lib/batteries/capacity-basis.ts",
      "src/lib/batteries/user-battery-bridge.ts",
      "src/lib/batteries/dimension-defaults.ts",
      "src/lib/calculations/shared/voltage-tables.ts",
    ]));
    expect(closure).not.toContain("src/lib/batteries/schemas.ts");
    expect(closure).not.toContain("src/lib/batteries/selection-schemas.ts");
    // EBATT-956 Sprint 1: discharge-adequacy is materialised (it value-imports the extracted
    // formatter), so like schemas/selection-schemas it must not be a tree-closure file.
    expect(closure).not.toContain("src/lib/batteries/discharge-adequacy.ts");
    // EBATT-956 Sprint 2: selection-reasoning is materialised too; capacity-basis, which it
    // value-imports, stays in the tree closure.
    expect(closure).not.toContain("src/lib/batteries/selection-reasoning.ts");
    expect(closure).toContain("src/lib/batteries/capacity-basis.ts");
    // EBATT-804 extracted `fetchCatalogueWindow` into this tree module. It
    // value-imports ./queries, and a TREE importer's materialised specifier
    // enters the closure by design (see `stageClosure`), so queries is now
    // part of the LIVE closure. Stage copies predate the module and never
    // import it, so their replay closure still skips the materialised queries;
    // `loadStageEngine`'s drift check is what refuses a mixed engine.
    expect(closure).toContain("src/lib/batteries/selection-catalogue-window.ts");
    expect(closure).toContain("src/lib/batteries/queries.ts");
  });

  it("should order the nine stages S0…S7 then LIVE with unique 40-hex SHAs", () => {
    expect(STAGES.map((s) => s.id)).toEqual(["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "LIVE"]);
    expect(STAGES[STAGES.length - 1].sha).toBeNull();
    const shas = STAGES.slice(0, -1).map((s) => s.sha);
    shas.forEach((sha) => expect(sha).toMatch(/^[0-9a-f]{40}$/));
    expect(new Set(shas).size).toBe(8);
    // EBATT-960 Sprint 1 re-baselined S6 to the commit that carries the additive tenant.ts change;
    // its batteries engine files are byte-identical to the EBATT-956 snapshot (6e54d209).
    expect(STAGES.find((s) => s.id === "S6")?.sha).toBe("f8f009c763705132b0159214cb5e9df321cad7a4");
    // EBATT-960 re-baselined S7 to the merge carrying EBATT-956 Sprint 2 and the tenant.ts change;
    // its batteries engine files are byte-identical to EBATT-956 Sprint 2's snapshot (33fe0138).
    expect(STAGES.find((s) => s.id === "S7")?.sha).toBe("ebabcfe39bf9d1de16ed074209ac9b0124b72648");
  });
});
