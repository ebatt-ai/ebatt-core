/**
 * Decommission assertions for the legacy EBATT-235 atlas-ingest webhook
 * (EBATT-319 Sprint 4 — FINAL).
 *
 * The ungated `POST /api/v1/admin/atlas-ingest` write path and its orphaned
 * schema were deleted this sprint; the reviewed promotion path (EBATT-317/318)
 * supersedes it. These assertions pin that:
 *   1. the legacy route module file is gone (so App Router serves 404),
 *   2. its now-orphaned schema file is gone,
 *   3. the FROZEN `/kb` ingest route (EBATT-236) still exports its POST handler,
 *   4. the FROZEN `kb-confidence-inputs` route still exports its GET handler.
 *
 * File-absence is asserted with `existsSync` (deterministic, no dependence on
 * vitest's `@/app` alias-resolver rejection behaviour for a missing path —
 * matches the h2-zones-page.test.ts precedent). Handler survival is asserted
 * with the same dynamic-import idiom the deleted route tests used.
 */
import { describe, it, expect } from "vitest";
import { existsSync } from "fs";
import { join } from "path";

const SRC = join(process.cwd(), "src");

describe("legacy atlas-ingest webhook decommission (EBATT-235 → EBATT-319 Sprint 4)", () => {
  it("legacy route module is deleted (POST /api/v1/admin/atlas-ingest now 404s)", () => {
    expect(
      existsSync(join(SRC, "app/api/v1/admin/atlas-ingest/route.ts")),
    ).toBe(false);
  });

  it("orphaned atlas-ingest schema module is deleted", () => {
    expect(
      existsSync(join(SRC, "lib/import-export/atlas-ingest-schema.ts")),
    ).toBe(false);
  });

  it("FROZEN /kb ingest route still exports its POST handler", async () => {
    const mod = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    expect(typeof mod.POST).toBe("function");
  });

  it("FROZEN kb-confidence-inputs route still exports its GET handler", async () => {
    const mod = await import(
      "@/app/api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs/route"
    );
    expect(typeof mod.GET).toBe("function");
  });
});
