/**
 * Tests for the anonymous calculator free-use quota (EBATT-363 Sprint 1).
 * Uses a mock D1Database following the idiom in api-keys-queries.test.ts.
 */
import { describe, it, expect, vi } from "vitest";
import {
  consumeAnonCalcQuota,
  ANON_CALC_FREE_USES,
  ANON_CALC_FREE_USES_BY_SCOPE,
  type AnonCalcScope,
} from "@/lib/quota/anon-calc-quota";
import type { D1Database } from "@/lib/cloudflare-types";

/**
 * Returns the stubbed db plus the `prepare`/`bind` spies, so the keying cases
 * can assert on the arguments the query was built with.
 */
function createMockDb(overrides?: { firstResult?: unknown }): {
  db: D1Database;
  prepare: ReturnType<typeof vi.fn>;
  bind: ReturnType<typeof vi.fn>;
} {
  const bind = vi.fn();
  const stmt = {
    bind,
    first: vi.fn().mockResolvedValue(overrides?.firstResult ?? null),
    all: vi.fn().mockResolvedValue({ results: [], success: true }),
    run: vi.fn().mockResolvedValue({ success: true }),
    raw: vi.fn().mockResolvedValue([]),
  };
  bind.mockReturnValue(stmt);
  const prepare = vi.fn().mockReturnValue(stmt);

  return {
    db: {
      prepare,
      dump: vi.fn(),
      batch: vi.fn(),
      exec: vi.fn(),
    } as unknown as D1Database,
    prepare,
    bind,
  };
}

describe("consumeAnonCalcQuota", () => {
  it("should allow the first call for a fresh anonId with 2 uses remaining", async () => {
    const { db } = createMockDb({ firstResult: { calc_count: 1 } });

    await expect(consumeAnonCalcQuota(db, "anon-a", "ieee485")).resolves.toEqual({
      allowed: true,
      used: 1,
      remaining: 2,
      limit: ANON_CALC_FREE_USES,
    });
  });

  it("should allow the third call with 0 remaining", async () => {
    const { db } = createMockDb({ firstResult: { calc_count: 3 } });

    await expect(consumeAnonCalcQuota(db, "anon-a", "ieee485")).resolves.toEqual({
      allowed: true,
      used: 3,
      remaining: 0,
      limit: ANON_CALC_FREE_USES,
    });
  });

  it("should reject the fourth call and report the monotone overshoot", async () => {
    const { db } = createMockDb({ firstResult: { calc_count: 4 } });

    // used climbs past the limit by design (see the UPSERT comment in the
    // library) — `allowed` is a pure comparison and stays false.
    await expect(consumeAnonCalcQuota(db, "anon-a", "ieee485")).resolves.toEqual({
      allowed: false,
      used: 4,
      remaining: 0,
      limit: ANON_CALC_FREE_USES,
    });
  });

  // Cases 4 and 5: the stub cannot model real SQL keying, so these assert only
  // that the statement keys on (anon_id, scope) and that the distinct values
  // reach `bind`. The real isolation proof is the migration's composite PRIMARY
  // KEY exercised against a live D1 (plan §8 runtime gate), not this stub.
  it("should key the upsert on the anonId so two anon sessions cannot share a budget", async () => {
    const { db, prepare, bind } = createMockDb({ firstResult: { calc_count: 1 } });

    await consumeAnonCalcQuota(db, "anon-a", "ieee485");
    await consumeAnonCalcQuota(db, "anon-b", "ieee485");

    expect(prepare.mock.calls[0][0]).toContain("ON CONFLICT(anon_id, scope)");
    expect(bind).toHaveBeenNthCalledWith(1, "anon-a", "ieee485");
    expect(bind).toHaveBeenNthCalledWith(2, "anon-b", "ieee485");
  });

  it("should key the upsert on the scope so two scopes cannot share a budget", async () => {
    const { db, prepare, bind } = createMockDb({ firstResult: { calc_count: 1 } });
    // EBATT-386 Sprint 1 widened AnonCalcScope to "ieee485" | "spatial", so the
    // second scope here is real and needs no cast. The stub cannot model SQL
    // keying; this asserts the statement keys on (anon_id, scope) and that the
    // distinct scope values reach `bind`.
    const otherScope: AnonCalcScope = "spatial";

    await consumeAnonCalcQuota(db, "anon-a", "ieee485");
    await consumeAnonCalcQuota(db, "anon-a", otherScope);

    expect(prepare.mock.calls[0][0]).toContain("ON CONFLICT(anon_id, scope)");
    expect(bind).toHaveBeenNthCalledWith(1, "anon-a", "ieee485");
    expect(bind).toHaveBeenNthCalledWith(2, "anon-a", "spatial");
  });

  it("should resolve each scope's allowance from ANON_CALC_FREE_USES_BY_SCOPE", async () => {
    // EBATT-386 / ADDENDUM 1 CORRECTION B: the `scope` argument must select the
    // ALLOWANCE, not just the row. If a future edit reintroduces the bare
    // module constant this case fails as soon as the two numbers differ.
    const { db } = createMockDb({ firstResult: { calc_count: 4 } });

    const ieee = await consumeAnonCalcQuota(db, "anon-a", "ieee485");
    const spatial = await consumeAnonCalcQuota(db, "anon-a", "spatial");

    expect(ieee.limit).toBe(ANON_CALC_FREE_USES_BY_SCOPE.ieee485);
    expect(spatial.limit).toBe(ANON_CALC_FREE_USES_BY_SCOPE.spatial);
    expect(ieee.limit).toBe(ANON_CALC_FREE_USES);
  });

  it("should default to used=1 without throwing when first() returns null", async () => {
    const { db } = createMockDb({ firstResult: null });

    await expect(consumeAnonCalcQuota(db, "anon-a", "ieee485")).resolves.toEqual({
      allowed: true,
      used: 1,
      remaining: 2,
      limit: ANON_CALC_FREE_USES,
    });
  });
});
