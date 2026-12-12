/**
 * Capability guard tests (EBATT-671 Sprint 4, spec Sprint 3 case 10; plan
 * §4.2): fail closed on a missing actor or org, then require the active
 * capability, then the membership role. Pure module, no mocks.
 */
import { describe, expect, it } from "vitest";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { requireOrgCapability } from "@/lib/orgs/capability-guard";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

const KERERU = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };
const ROLES: readonly MembershipRole[] = ["owner", "admin"];

function actor(
  overrides: Partial<ActorContext> = {},
  capabilities: Capability[] = ["C1"],
  role: MembershipRole | null = "admin",
): ActorContext {
  return {
    org: KERERU,
    membershipRole: role,
    projectAccess: "all",
    canSeeCost: false,
    capabilities,
    isOperatorStaff: false,
    ...overrides,
  };
}

describe("requireOrgCapability (EBATT-671 Sprint 4)", () => {
  it("refuses an undefined actor", () => {
    expect(requireOrgCapability(undefined, "C1", ROLES)).toEqual({
      authorized: false,
      status: 403,
      error: "You have no acting organisation.",
    });
  });

  it("refuses a null acting org", () => {
    expect(requireOrgCapability(actor({ org: null, membershipRole: null }), "C1", ROLES)).toEqual({
      authorized: false,
      status: 403,
      error: "You have no acting organisation.",
    });
  });

  it("refuses an org without the C1 grant", () => {
    expect(requireOrgCapability(actor({}, [], "admin"), "C1", ROLES)).toEqual({
      authorized: false,
      status: 403,
      error: "Kereru Power does not hold capability C1.",
    });
  });

  it("refuses a member without an owner/admin role", () => {
    const result = requireOrgCapability(actor({}, ["C1"], "member"), "C1", ROLES);
    expect(result).toEqual({
      authorized: false,
      status: 403,
      error: "This action requires the owner or admin role in Kereru Power.",
    });
  });

  it("refuses a viewer", () => {
    expect(requireOrgCapability(actor({}, ["C1"], "viewer"), "C1", ROLES)).toEqual({
      authorized: false,
      status: 403,
      error: "This action requires the owner or admin role in Kereru Power.",
    });
  });

  it("authorises an admin of a C1 org", () => {
    expect(requireOrgCapability(actor(), "C1", ROLES)).toEqual({
      authorized: true,
      orgId: "org_kereru",
    });
  });

  it("authorises an owner of a C1 org", () => {
    expect(requireOrgCapability(actor({}, ["C1"], "owner"), "C1", ROLES)).toEqual({
      authorized: true,
      orgId: "org_kereru",
    });
  });
});
