/**
 * The battery read-visibility rule (EBATT-BUGFIX-1531, ADR-026): the spec table,
 * verbatim, for a non-default tenant and for DEFAULT_TENANT_ID under every scope.
 */
import { describe, it, expect, vi } from "vitest";
import type { CatalogScope, TenantConfig } from "@/lib/api/tenant";
import {
  batteryVisibility,
  batteryVisibilityForTenantId,
  batteryVisibilityKey,
  lazyBatteryVisibility,
  visibleBatteryClause,
  type BatteryVisibilityEnv,
} from "@/lib/batteries/visibility";

const SINGLE = "b.tenant_id = ?";

describe("visibleBatteryClause", () => {
  it.each<[string, CatalogScope, { where: string; binds: string[] }]>([
    ["kereru", "tenant_plus_global", { where: "b.tenant_id IN (?, ?)", binds: ["kereru", "ebatt"] }],
    ["kereru", "tenant_only", { where: SINGLE, binds: ["kereru"] }],
    ["kereru", "global", { where: SINGLE, binds: ["ebatt"] }],
    ["ebatt", "tenant_plus_global", { where: SINGLE, binds: ["ebatt"] }],
    ["ebatt", "tenant_only", { where: SINGLE, binds: ["ebatt"] }],
    ["ebatt", "global", { where: SINGLE, binds: ["ebatt"] }],
  ])("should give %s under %s exactly the table's clause and binds", (tenantId, scope, expected) => {
    expect(visibleBatteryClause({ tenantId, scope })).toEqual(expected);
  });
});

function tenant(id: string, catalogScope?: unknown): TenantConfig {
  return { id, catalogScope } as TenantConfig;
}

describe("batteryVisibility", () => {
  it.each<CatalogScope>(["global", "tenant_only", "tenant_plus_global"])(
    "should carry a valid %s scope through unchanged",
    (scope) => {
      expect(batteryVisibility(tenant("kereru", scope))).toEqual({ tenantId: "kereru", scope });
    },
  );

  it("should default an absent scope (pre-0081 KV JSON) to tenant_plus_global", () => {
    expect(batteryVisibility(tenant("kereru"))).toEqual({ tenantId: "kereru", scope: "tenant_plus_global" });
  });

  it("should normalise an unknown scope to tenant_plus_global", () => {
    expect(batteryVisibility(tenant("kereru", "everything"))).toEqual({
      tenantId: "kereru",
      scope: "tenant_plus_global",
    });
  });
});

/** A D1 double answering `SELECT * FROM tenants WHERE id = ?` with `row` (or no row). */
function tenantDb(row: Record<string, unknown> | null): {
  env: BatteryVisibilityEnv;
  first: ReturnType<typeof vi.fn>;
  bind: ReturnType<typeof vi.fn>;
} {
  const first = vi.fn().mockResolvedValue(row);
  const bind = vi.fn().mockReturnValue({ first });
  const env = { DB: { prepare: vi.fn().mockReturnValue({ bind }) } } as unknown as BatteryVisibilityEnv;
  return { env, first, bind };
}

describe("batteryVisibilityForTenantId", () => {
  it("should read the scope from the tenant row", async () => {
    const { env, bind } = tenantDb({ id: "kereru", catalog_scope: "tenant_plus_global" });
    await expect(batteryVisibilityForTenantId("kereru", env)).resolves.toEqual({
      tenantId: "kereru",
      scope: "tenant_plus_global",
    });
    expect(bind).toHaveBeenCalledWith("kereru");
  });

  it("should carry a tenant_only row through, so that tenant reads only its own rows", async () => {
    const { env } = tenantDb({ id: "acme", catalog_scope: "tenant_only" });
    const v = await batteryVisibilityForTenantId("acme", env);
    expect(visibleBatteryClause(v)).toEqual({ where: SINGLE, binds: ["acme"] });
  });

  it("should keep the caller's own id when the tenant row is missing (never read as another tenant)", async () => {
    const { env } = tenantDb(null);
    const v = await batteryVisibilityForTenantId("ghost", env);
    expect(v).toEqual({ tenantId: "ghost", scope: "tenant_plus_global" });
    expect(visibleBatteryClause(v).binds).toEqual(["ghost", "ebatt"]);
  });

  it("should give the ebatt tenant exactly the pre-fix SQL", async () => {
    const { env } = tenantDb({ id: "ebatt", catalog_scope: "tenant_plus_global" });
    const v = await batteryVisibilityForTenantId("ebatt", env);
    expect(visibleBatteryClause(v)).toEqual({ where: SINGLE, binds: ["ebatt"] });
  });
});

describe("lazyBatteryVisibility", () => {
  it("should not touch D1 until first called, then resolve once across calls", async () => {
    const { env, first } = tenantDb({ id: "kereru", catalog_scope: "tenant_plus_global" });
    const visibility = lazyBatteryVisibility("kereru", env);
    expect(first).not.toHaveBeenCalled();

    const [a, b] = await Promise.all([visibility(), visibility()]);
    const c = await visibility();

    expect(first).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ tenantId: "kereru", scope: "tenant_plus_global" });
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it("should retry after a failed lookup instead of memoising the rejection", async () => {
    const { env, first } = tenantDb({ id: "kereru", catalog_scope: "tenant_only" });
    // EBATT-682 A15-x: a failed tenant_domains read retries the legacy statement, so a D1 outage
    // fails both statements of the first lookup.
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    first.mockRejectedValueOnce(new Error("D1 unavailable")).mockRejectedValueOnce(new Error("D1 unavailable"));
    const visibility = lazyBatteryVisibility("kereru", env);

    await expect(visibility()).rejects.toThrow("D1 unavailable");
    await expect(visibility()).resolves.toEqual({ tenantId: "kereru", scope: "tenant_only" });
    expect(first).toHaveBeenCalledTimes(3);
    error.mockRestore();
  });
});

describe("batteryVisibilityKey", () => {
  it("should differ between a Kereru Power and an eBatt reader", () => {
    expect(batteryVisibilityKey({ tenantId: "kereru", scope: "tenant_plus_global" })).toBe("kereru,ebatt");
    expect(batteryVisibilityKey({ tenantId: "ebatt", scope: "tenant_plus_global" })).toBe("ebatt");
  });

  it("should be equal exactly when the readable rows are equal", () => {
    expect(batteryVisibilityKey({ tenantId: "kereru", scope: "global" })).toBe(
      batteryVisibilityKey({ tenantId: "ebatt", scope: "tenant_only" }),
    );
    expect(batteryVisibilityKey({ tenantId: "kereru", scope: "tenant_only" })).not.toBe(
      batteryVisibilityKey({ tenantId: "ebatt", scope: "tenant_only" }),
    );
  });
});
