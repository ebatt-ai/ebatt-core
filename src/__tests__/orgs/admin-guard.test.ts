/**
 * EBATT-669 (MT-P1B-S1) Sprint 3: the pure admin rules (spec §2.2 rules 1–4).
 *
 * Every row of §2.2 rules 1–4, including operator and personal acting orgs, viewer/member actors,
 * admin granting owner, admin removing an owner, and the vendor_join membership (409 on removal,
 * allowed on an access change). Proves the pre-check messages; the SQL predicates that actually
 * enforce the rules are `invitations.test.ts` (A2) and Sprint 5's `members.test.ts`.
 */
import { describe, expect, it } from "vitest";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { memberChangeDenial, orgAdminDenial, roleGrantDenial } from "@/lib/orgs/admin-guard";
import type { MembershipRole, MembershipSource, OrgKind } from "@/lib/orgs/types";

const actor = (kind: OrgKind, role: MembershipRole | null): ActorContext => ({
  org: { id: "org_1", slug: "one", kind, name: "One" },
  membershipRole: role,
  projectAccess: role ? "own" : null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
});

const NO_MEMBERSHIP: ActorContext = {
  org: null, membershipRole: null, projectAccess: null, canSeeCost: false, capabilities: [],
  isOperatorStaff: false,
};

describe("orgAdminDenial (spec §2.2 rule 1)", () => {
  it("should refuse when there is no actor, no acting org or no membership role", () => {
    expect(orgAdminDenial(undefined)).toEqual({ status: 403, message: "You have no acting organisation." });
    expect(orgAdminDenial(NO_MEMBERSHIP)).toEqual({ status: 403, message: "You have no acting organisation." });
    expect(orgAdminDenial(actor("business", null))).toEqual({ status: 403, message: "You have no acting organisation." });
  });

  it("should refuse the operator org even for an owner", () => {
    expect(orgAdminDenial(actor("operator", "owner"))).toEqual({
      status: 403, message: "Operator organisation membership is managed by the platform operator.",
    });
  });

  it("should refuse a personal org even for its owner", () => {
    expect(orgAdminDenial(actor("personal", "owner"))).toEqual({
      status: 403, message: "Members are managed only for business organisations.",
    });
  });

  it("should refuse a viewer or member of a business org with the org's name", () => {
    expect(orgAdminDenial(actor("business", "viewer"))).toEqual({
      status: 403, message: "Only an owner or admin of One can manage members.",
    });
    expect(orgAdminDenial(actor("business", "member"))).toEqual({
      status: 403, message: "Only an owner or admin of One can manage members.",
    });
  });

  it("should allow an admin or owner of a business org", () => {
    expect(orgAdminDenial(actor("business", "admin"))).toBeNull();
    expect(orgAdminDenial(actor("business", "owner"))).toBeNull();
  });
});

describe("roleGrantDenial (spec §2.2 rule 2)", () => {
  const message = { status: 403, message: "Only an owner can grant the owner role." };

  it.each([
    ["admin", "owner", message],
    ["owner", "owner", null],
    ["admin", "admin", null],
    ["owner", "admin", null],
  ] as const)("actor %s granting %s", (actorRole, granted, expected) => {
    expect(roleGrantDenial(actorRole, granted)).toEqual(expected);
  });
});

describe("memberChangeDenial (spec §2.2 rules 2 and 4)", () => {
  const ownerMessage = { status: 403, message: "Only an owner can change or remove an owner." };
  const vendorMessage = {
    status: 409,
    message: "This membership comes from the vendor portal account and returns at the next sign-in; ask the platform operator.",
  };
  const target = (role: MembershipRole, source: MembershipSource = "invitation") => ({ role, source });

  it("should refuse an admin acting on an owner, for a change and for a removal", () => {
    expect(memberChangeDenial("admin", target("owner"), { role: "member" })).toEqual(ownerMessage);
    expect(memberChangeDenial("admin", target("owner"), "remove")).toEqual(ownerMessage);
  });

  it("should refuse a removal of a vendor_join member even for an owner", () => {
    expect(memberChangeDenial("owner", target("member", "vendor_join"), "remove")).toEqual(vendorMessage);
  });

  it("should allow an owner to change a vendor_join member's access", () => {
    expect(memberChangeDenial("owner", target("member", "vendor_join"), {})).toBeNull();
  });

  it("should refuse an admin changing a member's role to owner", () => {
    expect(memberChangeDenial("admin", target("member"), { role: "owner" })).toEqual({
      status: 403, message: "Only an owner can grant the owner role.",
    });
  });

  it("should allow an owner to remove a non-vendor member", () => {
    expect(memberChangeDenial("owner", target("member"), "remove")).toBeNull();
  });
});
