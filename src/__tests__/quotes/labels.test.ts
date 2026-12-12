/**
 * EBATT-666 Sprint 2: the pinned quote vocabulary. One declaration per label, and the reason copy
 * covers exactly the stable tokens `computeFirmness` returns. The grep test matches declarations
 * only (`=\s*"…"`), per A10, because `src/lib/marketing/generated-adr-content.ts` contains both
 * pinned strings as prose.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  FIRMNESS_REASON_LABELS,
  FIRM_PRICE_LABEL,
  INDICATIVE_ENVELOPE_LABEL,
  INDICATIVE_PRICE_LABEL,
  VENDOR_CONFIRMED_LABEL,
} from "@/lib/quotes/labels";
import type { FirmnessReason } from "@/lib/quotes/quote-types";

const PINNED = [
  "Indicative (envelope)",
  "Vendor confirmed",
  "Firm price",
] as const;

function isTestSource(path: string): boolean {
  return (
    path.includes("__tests__") || path.includes(".test.") || path.includes(".spec.")
  );
}

function walk(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!isTestSource(`${path}/`)) found.push(...walk(path));
    } else if (/\.(?:ts|tsx)$/.test(entry.name) && !isTestSource(path)) {
      found.push(path);
    }
  }
  return found;
}

function declarations(): { file: string; label: string }[] {
  const pattern = new RegExp(`=\\s*"(${PINNED.map((label) => label.replace(/[()]/g, "\\$&")).join("|")})"`, "g");
  const hits: { file: string; label: string }[] = [];
  for (const dir of ["src/lib", "src/components"]) {
    for (const file of walk(join(process.cwd(), dir))) {
      const source = readFileSync(file, "utf-8");
      for (const match of source.matchAll(pattern)) {
        hits.push({ file: relative(process.cwd(), file), label: match[1] });
      }
    }
  }
  return hits;
}

describe("EBATT-666 Sprint 2 — pinned quote labels", () => {
  it("should declare the pinned strings with their exact values", () => {
    expect(INDICATIVE_ENVELOPE_LABEL).toBe("Indicative (envelope)");
    expect(VENDOR_CONFIRMED_LABEL).toBe("Vendor confirmed");
    expect(FIRM_PRICE_LABEL).toBe("Firm price");
    expect(INDICATIVE_PRICE_LABEL).toBe("Indicative");
  });

  it("should describe exactly the five firmness reason tokens", () => {
    const tokens: FirmnessReason[] = [
      "tax_unresolved",
      "line_unconfirmed",
      "engine_check_failed",
      "valid_until_missing",
      "valid_until_passed",
    ];
    expect(Object.keys(FIRMNESS_REASON_LABELS).sort()).toEqual([...tokens].sort());
    for (const token of tokens) expect(FIRMNESS_REASON_LABELS[token]).toBeTruthy();
  });

  it("should declare each pinned string exactly once, in the labels module", () => {
    const hits = declarations();
    for (const label of PINNED) {
      const forLabel = hits.filter((hit) => hit.label === label);
      expect(forLabel).toEqual([{ file: "src/lib/quotes/labels.ts", label }]);
    }
  });
});
