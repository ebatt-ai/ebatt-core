/**
 * EBATT-353 drift guard: no CI seed script may re-introduce a
 * `doc_register.doc_type` CHECK constraint.
 *
 * Migration 0068 (`migrations/0068_doc-register-doctype-codification.sql:44`)
 * table-rebuilds `doc_register` with that constraint REMOVED and moves
 * vocabulary enforcement permanently to the app layer
 * (`z.enum(DOC_TYPES_V2)` at every insert path). A DB built fresh from
 * `migrations/` therefore has none.
 *
 * `scripts/seed-expert-reply-e2e.ts` used to table-rebuild `doc_register`
 * AFTER migrations ran, re-adding a hard-coded 22-value vocabulary list that
 * predates 0068. That list omitted the five EBATT-324 additions, so the
 * runtime-acceptance matrix row 22 (`e2e/ebatt-335-add-charger.runtime.spec.ts`
 * `[RA-3]`, an authed `DCSC_REPORT`/`S0` save) hit
 * `D1_ERROR: CHECK constraint failed: doc_type` and the route returned HTTP 500.
 * This guard is that root cause turned into a standing assertion.
 *
 * Static-source only: `readFileSync` + regex, no D1 and no network — the same
 * convention as `src/__tests__/migrations/*.test.ts` and the two sibling guards
 * in this directory.
 *
 * Scope: an EXPLICIT list of the seed scripts
 * `.github/workflows/e2e-runtime-acceptance.yml` invokes — never a glob over
 * `scripts/**`. Two files under `scripts/diag/` (`fixtures/family-schema-seed.sql`,
 * `d1-fk-rebuild-repro.sh`) deliberately carry such a constraint: they are the
 * D1 error-7500 FK-rebuild reproduction fixtures and must keep it, so a
 * broadened scan would go permanently red on them. An explicit list also fails
 * loudly if a seed is renamed, which is the correct behaviour for a drift guard.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DOC_TYPES_V2 } from "@/lib/doc-register/types";

const SCRIPTS_DIR = join(process.cwd(), "scripts");

/** The seed scripts the e2e runtime-acceptance workflow runs, by explicit name. */
const CI_SEED_SCRIPTS = [
  "seed-expert-reply-e2e.ts",
  "seed-admin-expert-requests-e2e.ts",
  "seed-expert-queue-e2e.ts",
  "seed-admin-role-update-e2e.ts",
  "seed-design-studio-e2e.ts",
  "seed-runtime-acceptance-e2e.ts",
  // EBATT-403 wired this seed into ebatt-269-runtime; it is now a CI seed and
  // in scope for the doc_type CHECK drift guard like its six siblings.
  "seed-ebatt-333-schedules-e2e.ts",
] as const;

/** The seed that performs the `doc_register` normalisation rebuild. */
const REBUILD_SEED = "seed-expert-reply-e2e.ts";

/**
 * Absence assertions run against comment-stripped source so prose that merely
 * DESCRIBES the historical constraint cannot false-match. Three stages, because
 * these are TypeScript files carrying SQL template literals:
 *   1. SQL `--` line comments (inside the template literals)
 *   2. `/* … *\/` block and JSDoc comments
 *   3. TypeScript `//` line comments — the `[^:]` guard spares `://` in URLs
 */
function stripComments(source: string): string {
  return source
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
}

function readSeed(name: string): string {
  const path = join(SCRIPTS_DIR, name);
  // Fail loudly rather than silently passing on a renamed/removed seed.
  expect(existsSync(path), `${name} is missing from scripts/`).toBe(true);
  return readFileSync(path, "utf-8");
}

const rebuildSeedCode = stripComments(readSeed(REBUILD_SEED));

describe("CI seed scripts: doc_register shape (EBATT-353)", () => {
  it.each(CI_SEED_SCRIPTS)(
    "%s does not re-introduce a doc_type CHECK (migration 0068 removed it)",
    (name) => {
      expect(stripComments(readSeed(name))).not.toMatch(
        /CHECK\s*\(\s*doc_type\s+IN/i,
      );
    },
  );

  it("still rebuilds doc_register with FKs deferred", () => {
    expect(rebuildSeedCode).toMatch(/PRAGMA defer_foreign_keys = TRUE/);
    expect(rebuildSeedCode).toMatch(/ALTER TABLE \w+ RENAME TO doc_register/);
  });

  it("retains the CHECKs migration 0068 keeps", () => {
    expect(rebuildSeedCode).toMatch(/CHECK\(originator IN/);
    expect(rebuildSeedCode).toMatch(/CHECK\(current_status IN/);
  });

  it("declares doc_type with the post-0068 shape (column kept, no CHECK)", () => {
    expect(rebuildSeedCode).toMatch(/doc_type\s+TEXT\s+NOT\s+NULL/i);
  });

  it("DOC_TYPES_V2 contains the value row 22 saves", () => {
    expect(DOC_TYPES_V2).toContain("DCSC_REPORT");
  });
});

/**
 * EBATT-495 (T12) — the same class, one table over: no CI seed may give the
 * preview D1 a `users` column that `migrations/` does not define.
 *
 * `seed-expert-reply-e2e.ts` used to run an `ALTER TABLE users ADD COLUMN` for
 * a `name` column before every probe, so the §8.A runtime gate ran against a
 * shape neither production nor a fresh checkout has. Two routes SELECTed that
 * column and returned HTTP 500 everywhere else for months (#962). Removing the
 * compensation is EBATT-495 Sprint 2; this is that removal turned into a
 * standing assertion, over ALL the CI seeds rather than the one, because the
 * next author to meet a parse error has the same reach for the same hack.
 *
 * Runs against comment-stripped source (the same `stripComments` the doc_type
 * assertions above use), so the prose in this file and the historical notes
 * still carried by three sibling seeds cannot false-match.
 */
describe("CI seed scripts: users column shape (EBATT-495)", () => {
  /** Bare or double-quoted identifiers, whitespace- and case-insensitive. */
  const ADD_USERS_NAME_COLUMN =
    /ALTER\s+TABLE\s+"?users"?\s+ADD\s+(?:COLUMN\s+)?"?name"?/i;

  it.each(CI_SEED_SCRIPTS)(
    "%s does not add a `name` column to users (no migration defines one)",
    (name) => {
      expect(stripComments(readSeed(name))).not.toMatch(ADD_USERS_NAME_COLUMN);
    },
  );

  it("detects the removed statement, so the assertion is not vacuous", () => {
    // The literal this guard exists to reject, verbatim as the seed carried it.
    expect("ALTER TABLE users ADD COLUMN name TEXT;").toMatch(
      ADD_USERS_NAME_COLUMN,
    );
    // …and does not over-reach onto the columns migrations/ DOES add (0004, 0007)
    // or onto a different table's `name`.
    expect("ALTER TABLE users ADD COLUMN tenant_id TEXT;").not.toMatch(
      ADD_USERS_NAME_COLUMN,
    );
    expect("ALTER TABLE project_contexts ADD COLUMN name TEXT;").not.toMatch(
      ADD_USERS_NAME_COLUMN,
    );
  });
});
