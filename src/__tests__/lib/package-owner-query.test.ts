/**
 * Unit tests for getPackageOwnerUserId — namespace-resilient ownership resolution.
 *
 * EBATT-211 Phase 1 established single-JOIN resolution
 * (design_packages → project_contexts.user_id). EBATT-332 Sprint 3 makes it resilient
 * across BOTH project namespaces: `design_packages.project_id` may hold either a
 * `project_contexts.id` (canonical) or a legacy `project_workflows.id` (the
 * `GET /api/v1/design-package/data` path files it under `workflow.id`). Resolution is
 * now `COALESCE(pc.user_id, pw.user_id)` over dual LEFT JOINs, canonical preferred.
 *
 * HONEST LIMITATION (mock-D1): the mock D1 below cannot execute a real LEFT JOIN or
 * COALESCE — it returns whatever `first()` is stubbed to, ignoring the SQL. So the
 * "canonical-keyed" (pc) and "legacy-keyed" (pw) cases are functionally identical at
 * this layer; both only prove the function returns the resolved `user_id` verbatim.
 * The dual-namespace behavior is proven STRUCTURALLY by the SQL-shape assertion (the
 * query must reference project_contexts AND project_workflows AND COALESCE, and bind
 * only the packageId). Real DB-level cross-namespace resolution — an owner of a
 * legacy-keyed package rendering instead of 404 — is deferred to the Sprint 4
 * authenticated-preview E2E (SPEC §8.A). This mirrors the mock-D1 limitation recorded
 * in Sprint 1's known issues (#5).
 */
import { describe, it, expect, vi } from "vitest";
import { getPackageOwnerUserId } from "@/lib/design-package/package-queries";

function createMockDB(firstResult: { user_id: string | null } | null) {
  const stmt = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(firstResult),
  };
  const prepare = vi.fn().mockReturnValue(stmt);
  return {
    db: { prepare } as never,
    prepare,
    stmt,
  };
}

describe("getPackageOwnerUserId", () => {
  it("resolves the owner for a canonical project_contexts-keyed package (via pc)", async () => {
    const { db, stmt } = createMockDB({ user_id: "user-pc" });
    const result = await getPackageOwnerUserId(db, "pkg-pc");
    expect(result).toBe("user-pc");
    expect(stmt.bind).toHaveBeenCalledWith("pkg-pc");
  });

  it("resolves the owner for a legacy project_workflows-keyed package (via pw fallback)", async () => {
    // Mock-D1 cannot run the real COALESCE — this proves the function returns the
    // resolved user_id verbatim; the pw-fallback branch itself is proven by the
    // SQL-shape assertion below, not by a live JOIN (see file header limitation note).
    const { db, stmt } = createMockDB({ user_id: "user-pw" });
    const result = await getPackageOwnerUserId(db, "pkg-pw");
    expect(result).toBe("user-pw");
    expect(stmt.bind).toHaveBeenCalledWith("pkg-pw");
  });

  it("returns null when the package id matches no row", async () => {
    const { db } = createMockDB(null);
    const result = await getPackageOwnerUserId(db, "missing-pkg");
    expect(result).toBeNull();
  });

  it("returns null when the row matches neither namespace (COALESCE → null)", async () => {
    // Both LEFT JOINs miss → COALESCE(pc.user_id, pw.user_id) is NULL. Fail-closed:
    // a null owner never equals a session user id, so the page still gates.
    const { db } = createMockDB({ user_id: null });
    const result = await getPackageOwnerUserId(db, "orphan-pkg");
    expect(result).toBeNull();
  });

  it("queries both project namespaces via COALESCE, binding only the packageId", async () => {
    const { db, prepare, stmt } = createMockDB({ user_id: "user-xyz" });
    await getPackageOwnerUserId(db, "pkg-456");
    const sql = prepare.mock.calls[0][0] as string;
    expect(sql).toMatch(/design_packages/i);
    expect(sql).toMatch(/project_contexts/i);
    expect(sql).toMatch(/project_workflows/i);
    expect(sql).toMatch(/COALESCE/i);
    // packageId is the only bound parameter (the path param is already gated upstream).
    expect(stmt.bind).toHaveBeenCalledTimes(1);
    expect(stmt.bind).toHaveBeenCalledWith("pkg-456");
  });
});
