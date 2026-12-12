/**
 * EBATT-964 Sprint 2 — pin the NiCd plate-type map (spec 2.4). Exact strings only: no trimming, no
 * case folding, and another manufacturer's range is never guessed from its name.
 */
import { describe, expect, it, vi } from "vitest";

// The module carries `import 'server-only'`, which throws outside a react-server condition.
// MUST precede the module import.
vi.mock("server-only", () => ({}));

import { resolveNicadPlateType } from "@/lib/calculations/server/nicad/plate-type";
import type { NicadPlateType } from "@/lib/calculations/shared/nicad-method";

const SEEDED_RANGES: ReadonlyArray<readonly [string, NicadPlateType]> = [
  ["EBL Range", "L"],
  ["GN Series", "L"],
  ["GNZ Series", "M"],
  ["GNG Series", "H"],
  ["GNC Series", "sintered"],
];

describe("resolveNicadPlateType (EBATT-964 Sprint 2)", () => {
  it("maps the five seeded EverExceed ranges", () => {
    for (const [range, plate] of SEEDED_RANGES) {
      expect(resolveNicadPlateType("EverExceed", range)).toBe(plate);
    }
  });

  it("does not map another manufacturer's range from its name", () => {
    expect(resolveNicadPlateType("Acme Cells", "GN Series")).toBe("unknown");
  });

  it("is unknown with no product or an unseen range", () => {
    expect(resolveNicadPlateType(null, null)).toBe("unknown");
    expect(resolveNicadPlateType(undefined, undefined)).toBe("unknown");
    expect(resolveNicadPlateType("EverExceed", null)).toBe("unknown");
    expect(resolveNicadPlateType("EverExceed", "Unlisted Range")).toBe("unknown");
  });

  it("matches exactly: a case variant is unknown", () => {
    expect(resolveNicadPlateType("EverExceed", "gn series")).toBe("unknown");
  });
});
