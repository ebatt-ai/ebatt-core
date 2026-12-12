/**
 * Tests for RBAC authorization guard (EBATT-015 Sprint 1).
 * Covers: requireRole() hierarchy, edge cases.
 */
import { describe, it, expect } from "vitest";
import {
  requireRole,
  requireExpertOrSuperAdmin,
  isExpertQueueRole,
  requirePlatformRole,
  OPERATOR_ONLY_ERROR,
} from "@/lib/api/authorization";
import type { AuthContext } from "@/lib/api/auth-middleware";
import type { UserRole } from "@/lib/auth/types";
import type { ActorContext } from "@/lib/orgs/actor-context";

/** The neutral actor Sprint 1 introduced: no acting org, not an operator. */
function neutralActor(isOperatorStaff = false): ActorContext {
  return {
    org: null,
    membershipRole: null,
    projectAccess: null,
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff,
  };
}

function makeContext(role: UserRole): AuthContext {
  return {
    authMethod: "session",
    userId: "user-1",
    email: "test@example.com",
    tenantId: "ebatt",
    role,
    rateLimitTier: "free",
    actor: neutralActor(),
  };
}

describe("requireRole", () => {
  describe("user role", () => {
    const ctx = makeContext("user");

    it("should pass for minimumRole 'user'", () => {
      const result = requireRole(ctx, "user");
      expect(result.authorized).toBe(true);
    });

    it("should fail for minimumRole 'admin'", () => {
      const result = requireRole(ctx, "admin");
      expect(result.authorized).toBe(false);
      if (!result.authorized) {
        expect(result.status).toBe(403);
        expect(result.error).toContain("admin");
        expect(result.error).toContain("user");
      }
    });

    it("should fail for minimumRole 'super_admin'", () => {
      const result = requireRole(ctx, "super_admin");
      expect(result.authorized).toBe(false);
      if (!result.authorized) {
        expect(result.status).toBe(403);
      }
    });
  });

  describe("admin role", () => {
    const ctx = makeContext("admin");

    it("should pass for minimumRole 'user'", () => {
      expect(requireRole(ctx, "user").authorized).toBe(true);
    });

    it("should pass for minimumRole 'admin'", () => {
      expect(requireRole(ctx, "admin").authorized).toBe(true);
    });

    it("should fail for minimumRole 'super_admin'", () => {
      const result = requireRole(ctx, "super_admin");
      expect(result.authorized).toBe(false);
      if (!result.authorized) {
        expect(result.status).toBe(403);
        expect(result.error).toContain("super_admin");
        expect(result.error).toContain("admin");
      }
    });
  });

  describe("super_admin role", () => {
    const ctx = makeContext("super_admin");

    it("should pass for minimumRole 'user'", () => {
      expect(requireRole(ctx, "user").authorized).toBe(true);
    });

    it("should pass for minimumRole 'admin'", () => {
      expect(requireRole(ctx, "admin").authorized).toBe(true);
    });

    it("should pass for minimumRole 'super_admin'", () => {
      expect(requireRole(ctx, "super_admin").authorized).toBe(true);
    });
  });

  it("should default unknown role to user level (unauthorized for admin)", () => {
    const ctx = makeContext("unknown_role" as UserRole);
    const result = requireRole(ctx, "admin");
    expect(result.authorized).toBe(false);
  });
});

describe("requireExpertOrSuperAdmin (EBATT-287)", () => {
  it("should authorize expert role", () => {
    const result = requireExpertOrSuperAdmin(makeContext("expert"));
    expect(result.authorized).toBe(true);
  });

  it("should authorize super_admin role", () => {
    const result = requireExpertOrSuperAdmin(makeContext("super_admin"));
    expect(result.authorized).toBe(true);
  });

  it("should DENY admin role with 403 (allowlist, not hierarchy minimum)", () => {
    // Regression sentinel: admin (level 1) outranks expert (level 0) in
    // ROLE_HIERARCHY, but the gate is an explicit two-role allowlist, so admin
    // is intentionally denied. A hierarchy-minimum refactor would silently
    // admit admin (and user) here — this case guards against that.
    const result = requireExpertOrSuperAdmin(makeContext("admin"));
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
    }
  });

  it("should deny user role with 403", () => {
    const result = requireExpertOrSuperAdmin(makeContext("user"));
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
    }
  });

  it("should deny recipient role with 403", () => {
    const result = requireExpertOrSuperAdmin(makeContext("recipient"));
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
    }
  });

  it("should return 401 when no auth context is supplied", () => {
    const result = requireExpertOrSuperAdmin(null);
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(401);
    }
  });
});

describe("requirePlatformRole (EBATT-656 / MT-P1A-S1B, OD-20)", () => {
  it("should authorize an admin who is operator staff", () => {
    const result = requirePlatformRole(
      { role: "admin", actor: neutralActor(true) },
      "admin",
    );
    expect(result).toEqual({ authorized: true });
  });

  it("should refuse an admin who is not operator staff with the operator-only message", () => {
    const result = requirePlatformRole(
      { role: "admin", actor: neutralActor(false) },
      "admin",
    );
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
      expect(result.error).toBe(OPERATOR_ONLY_ERROR);
    }
  });

  it("should fail closed when the context carries no actor", () => {
    const result = requirePlatformRole({ role: "admin" }, "admin");
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
      expect(result.error).toBe(OPERATOR_ONLY_ERROR);
    }
  });

  it("should refuse a non-operator super_admin with the operator-only message", () => {
    const result = requirePlatformRole(
      { role: "super_admin", actor: neutralActor(false) },
      "admin",
    );
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
      expect(result.error).toBe(OPERATOR_ONLY_ERROR);
    }
  });

  it("should keep the role message for an operator-staff user (hierarchy runs first)", () => {
    const result = requirePlatformRole(
      { role: "user", actor: neutralActor(true) },
      "admin",
    );
    const roleResult = requireRole({ role: "user" }, "admin");
    expect(result.authorized).toBe(false);
    if (!result.authorized && !roleResult.authorized) {
      expect(result.status).toBe(403);
      expect(result.error).toBe(roleResult.error);
      expect(result.error).not.toBe(OPERATOR_ONLY_ERROR);
    }
  });

  it("should keep the hierarchy message when an operator-staff admin asks for super_admin", () => {
    const tooHigh = requirePlatformRole(
      { role: "admin", actor: neutralActor(true) },
      "super_admin",
    );
    expect(tooHigh.authorized).toBe(false);
    if (!tooHigh.authorized) {
      expect(tooHigh.status).toBe(403);
      expect(tooHigh.error).not.toBe(OPERATOR_ONLY_ERROR);
      expect(tooHigh.error).toContain("super_admin");
    }
  });

  it("should decide on operator membership, not the home tenant", () => {
    // Built through variables: the extra `homeTenantId` property is allowed on a
    // variable (excess-property checks only apply to fresh object literals), and
    // the guard no longer reads it.
    const kereruHomeOperator = { role: "admin" as const, homeTenantId: "kereru", actor: neutralActor(true) };
    expect(requirePlatformRole(kereruHomeOperator, "admin")).toEqual({ authorized: true });

    const ebattHomeNonOperator = { role: "admin" as const, homeTenantId: "ebatt", actor: neutralActor(false) };
    const result = requirePlatformRole(ebattHomeNonOperator, "admin");
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
      expect(result.error).toBe(OPERATOR_ONLY_ERROR);
    }
  });
});

describe("isExpertQueueRole (EBATT-287)", () => {
  it("should return true for expert and super_admin", () => {
    expect(isExpertQueueRole("expert")).toBe(true);
    expect(isExpertQueueRole("super_admin")).toBe(true);
  });

  it("should return false for admin, user, and recipient", () => {
    expect(isExpertQueueRole("admin")).toBe(false);
    expect(isExpertQueueRole("user")).toBe(false);
    expect(isExpertQueueRole("recipient")).toBe(false);
  });
});
