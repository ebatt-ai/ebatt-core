/**
 * EBATT-BUGFIX-714 guard: the two server-side Kt source comments must not attribute the Kt
 * data to IEEE 485 Annex A.
 *
 * ADR-016 ruling (l) rules the Annex A attribution false, and ruling (j.ii) rules that `nicad`
 * and `lithium` may carry no IEEE 485 attribution at all (`adr/ADR-016-capacity-rating-factor-kt.md`).
 * `constants-public.ts` records that no Annex A Table A.1 exists for any chemistry. The values'
 * true origin is unrecorded, so the comments say that and name no other source.
 *
 * Static source only: `readFileSync` + regex, no import of the scanned modules (both are
 * `server-only`), the family convention of `ieee485-methodology-claims-guard.test.ts`. Matches on
 * content, never on line number.
 *
 * Scope: these two files only. The remaining `Annex A` mentions in `src/` are guards,
 * diagnostics, prose or a known residual (ADR-016 (l.ii) census); a repo-wide ban would be red.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const KT_COMMENT_SITES = [
  "src/lib/calculations/server/tables/kt-factors.ts",
  "src/lib/calculations/server/utils-math.ts",
] as const;

/** Any spacing or case of "Annex A", so a reflowed comment cannot slip past. */
const ANNEX_A = /annex\s+a\b/i;

describe("EBATT-BUGFIX-714 — Kt source comments carry no Annex A attribution", () => {
  for (const file of KT_COMMENT_SITES) {
    it(`${file} does not contain "Annex A"`, () => {
      const path = join(process.cwd(), file);
      expect(existsSync(path), `${file} is missing: a rename would make this guard vacuous`).toBe(true);
      const src = readFileSync(path, "utf-8");
      expect(
        src,
        `${file} attributes Kt to IEEE 485 Annex A; ADR-016 rulings (l) and (j.ii) rule that false`,
      ).not.toMatch(ANNEX_A);
    });
  }
});
