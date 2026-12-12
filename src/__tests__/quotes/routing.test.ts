/**
 * EBATT-659 (MT-P1A-S2) Sprint 2 — the Phase 1A site-owner routing rule.
 *
 * Pure function, no D1: the rule is derived from stored state (tenants.owner_org_id + active
 * capability_grants) and decides whether an RFQ on a site is owner-routed or keeps the legacy
 * platform match. SiteOwnerFacts is what the Sprint 3 read layer will return, so these fixtures
 * are the shapes that read produces — including the NULL owner (ethospower) and the suspended
 * owner, which the Sprint 3 SQL's inner join collapses to the same NULL-owner shape.
 */
import { describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { EQUIPMENT_SOURCE_TYPE } from "@/lib/quotes/equipment-rfq";
import {
  DERIVED_DESIGN_SOURCE_TYPES,
  INVITATION_REASONS,
  NO_PUBLISHER,
  OWNER_ROUTED_CAPABILITIES,
  PLATFORM_ROUTING,
  PLATFORM_ROUTING_BLOCK,
  RFQ_ROUTING_MODES,
  describeRfqRouting,
  isInvitationRouted,
  isOwnerRouted,
  loadDerivedPublisherInvitation,
  publisherRoutingSummary,
  resolvePublisherRouting,
  resolveRfqRouting,
  standardSystemRelation,
  toStoredStandardSystemRef,
  type PublisherFacts,
  type SiteOwnerFacts,
} from "@/lib/quotes/routing";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const KERERU: SiteOwnerFacts = {
  orgId: "org_kereru",
  orgName: "Kereru Power",
  capabilities: ["C1", "C2", "C3", "C5", "C6"],
};

describe("EBATT-659 — resolveRfqRouting (Phase 1A)", () => {
  it("should owner-route a Kereru Power site to its owner, once, as site_owner", () => {
    expect(resolveRfqRouting(KERERU)).toEqual({
      mode: "owner_only",
      inviteeOrgId: "org_kereru",
      reason: "site_owner",
    });
  });

  it("should never owner-route the operator site, even with C2 and C3", () => {
    const operator: SiteOwnerFacts = {
      orgId: OPERATOR_ORG_ID,
      orgName: "eBatt",
      capabilities: ["C2", "C3"],
    };
    expect(resolveRfqRouting(operator)).toEqual(PLATFORM_ROUTING);
  });

  it("should keep platform matching for a business without C2/C3 and for a NULL owner", () => {
    const noRoutingGrant: SiteOwnerFacts = {
      orgId: "org_other",
      orgName: "Other Co",
      capabilities: ["C1", "C5", "C6"],
    };
    const suspendedOrAbsentOwner: SiteOwnerFacts = {
      orgId: null,
      orgName: null,
      capabilities: [],
    };
    expect(resolveRfqRouting(noRoutingGrant)).toEqual(PLATFORM_ROUTING);
    expect(resolveRfqRouting(suspendedOrAbsentOwner)).toEqual(PLATFORM_ROUTING);
  });

  it("should owner-route on C2 alone and on C3 alone", () => {
    const c2Only: SiteOwnerFacts = { orgId: "org_c2", orgName: "C2 Co", capabilities: ["C2"] };
    const c3Only: SiteOwnerFacts = { orgId: "org_c3", orgName: "C3 Co", capabilities: ["C3"] };
    expect(resolveRfqRouting(c2Only).mode).toBe("owner_only");
    expect(resolveRfqRouting(c3Only).mode).toBe("owner_only");
    expect(OWNER_ROUTED_CAPABILITIES).toEqual(["C2", "C3"]);
  });

  it("should narrow only owner-routed decisions with isOwnerRouted", () => {
    const routed = resolveRfqRouting(KERERU);
    expect(isOwnerRouted(routed)).toBe(true);
    if (isOwnerRouted(routed)) {
      // Type-level proof of the narrowing: no assertion is needed to read a string.
      expect(routed.inviteeOrgId).toBe("org_kereru");
      expect(routed.reason).toBe("site_owner");
    }
    expect(isOwnerRouted(PLATFORM_ROUTING)).toBe(false);
    expect(
      isOwnerRouted({ mode: "owner_only", inviteeOrgId: null, reason: null }),
    ).toBe(false);
  });

  it("should return exactly the three spec fields, never a widened decision", () => {
    expect(Object.keys(resolveRfqRouting(KERERU))).toEqual([
      "mode",
      "inviteeOrgId",
      "reason",
    ]);
    expect(Object.keys(resolveRfqRouting({ ...KERERU, orgId: null }))).toEqual([
      "mode",
      "inviteeOrgId",
      "reason",
    ]);
  });
});

describe("EBATT-679 Sprint 3 — publisher routing", () => {
  const KERERU_PUBLISHER: PublisherFacts = { orgId: "org_kereru", orgName: "Kereru Power" };
  const PUBLISHER_DECISION = {
    mode: "publisher_routed",
    inviteeOrgId: "org_kereru",
    reason: "selected_publisher",
  } as const;

  it("should keep an owner-routed site's decision by reference over a selected publisher (ADR-047 rule 4)", () => {
    const owner = resolveRfqRouting(KERERU);
    expect(resolvePublisherRouting(owner, KERERU_PUBLISHER)).toBe(owner);
  });

  it("should keep platform routing for a custodian (operator-published) row", () => {
    const custodian: PublisherFacts = { orgId: OPERATOR_ORG_ID, orgName: "eBatt" };
    expect(resolvePublisherRouting(PLATFORM_ROUTING, custodian)).toBe(PLATFORM_ROUTING);
  });

  it("should keep platform routing when there is no active publisher", () => {
    expect(resolvePublisherRouting(PLATFORM_ROUTING, NO_PUBLISHER)).toBe(PLATFORM_ROUTING);
  });

  it("should route a platform site to the selected non-custodian publisher", () => {
    expect(resolvePublisherRouting(PLATFORM_ROUTING, KERERU_PUBLISHER)).toEqual(PUBLISHER_DECISION);
  });

  it("should treat both invitation paths as invitation-routed and platform as not", () => {
    expect(isInvitationRouted(PUBLISHER_DECISION)).toBe(true);
    expect(isInvitationRouted(resolveRfqRouting(KERERU))).toBe(true);
    expect(isInvitationRouted(PLATFORM_ROUTING)).toBe(false);
    expect(isOwnerRouted(PUBLISHER_DECISION)).toBe(false);
  });

  it("should build a stored ref only when both columns are set", () => {
    expect(toStoredStandardSystemRef(null, 2, 1)).toBeNull();
    expect(toStoredStandardSystemRef(7, null, 1)).toBeNull();
    expect(toStoredStandardSystemRef(7, 2, 1)).toEqual({ id: 7, version: 2, rfqCreatedAt: 1 });
  });

  it("should name only the party on the block's own path", () => {
    const owner = resolveRfqRouting(KERERU);
    expect(describeRfqRouting(KERERU, PLATFORM_ROUTING)).toMatchObject({
      siteOwnerName: null,
      publisherName: null,
    });
    expect(describeRfqRouting(KERERU, owner)).toMatchObject({
      siteOwnerName: "Kereru Power",
      publisherName: null,
    });
    expect(describeRfqRouting(KERERU, PUBLISHER_DECISION, KERERU_PUBLISHER)).toMatchObject({
      siteOwnerName: null,
      publisherName: "Kereru Power",
    });
  });

  it("should carry a frozen platform block with both names null", () => {
    expect(PLATFORM_ROUTING_BLOCK).toEqual({
      mode: "platform",
      inviteeOrgId: null,
      reason: null,
      siteOwnerName: null,
      publisherName: null,
    });
    expect(Object.isFrozen(PLATFORM_ROUTING_BLOCK)).toBe(true);
  });

  it("should name the publisher, or a neutral fallback, in the summary sentence", () => {
    expect(publisherRoutingSummary("Kereru Power")).toContain("Kereru Power");
    expect(publisherRoutingSummary("Kereru Power")).toContain("platform-wide matching was not run");
    expect(publisherRoutingSummary(null)).toContain("the publisher");
  });

  it("should widen both vocabularies in order", () => {
    expect([...INVITATION_REASONS]).toEqual(["site_owner", "selected_publisher", "derived_from_publisher"]);
    expect([...RFQ_ROUTING_MODES]).toEqual(["platform", "owner_only", "publisher_routed"]);
  });
});

// --- EBATT-684 Sprint 5: selected vs derived, and the derived publisher invitation ---

const publisherDb = (row: unknown) => {
  const prepare = vi.fn(() => ({ bind: () => ({ first: async () => row }) }));
  return { db: { prepare } as unknown as D1Database, prepare };
};
const REF = { id: 679001, version: 2, rfqCreatedAt: 1760000000 };

describe("EBATT-684 — standardSystemRelation", () => {
  it("should call a DCSC pick selected and an equipment_rack design derived", () => {
    expect(standardSystemRelation("dcsc_configurator")).toBe("selected");
    expect(standardSystemRelation("equipment_rack")).toBe("derived");
    expect(DERIVED_DESIGN_SOURCE_TYPES).toContain(EQUIPMENT_SOURCE_TYPE);
  });

  it("should return null for every other source type and for a missing value", () => {
    expect(standardSystemRelation("manual")).toBeNull();
    expect(standardSystemRelation("ieee485_calculator")).toBeNull();
    expect(standardSystemRelation(null)).toBeNull();
    expect(standardSystemRelation(undefined)).toBeNull();
  });
});

describe("EBATT-684 — loadDerivedPublisherInvitation", () => {
  it("should invite an active non-custodian publisher as derived_from_publisher", async () => {
    const { db } = publisherDb({ org_id: "org_kereru", org_name: "Kereru Power" });
    expect(await loadDerivedPublisherInvitation(db, PLATFORM_ROUTING, REF)).toEqual({
      inviteeOrgId: "org_kereru",
      reason: "derived_from_publisher",
      publisherName: "Kereru Power",
    });
  });

  it("should return null for a custodian row or when no active row matches", async () => {
    const custodian = publisherDb({ org_id: OPERATOR_ORG_ID, org_name: "eBatt" });
    expect(await loadDerivedPublisherInvitation(custodian.db, PLATFORM_ROUTING, REF)).toBeNull();
    const absent = publisherDb(null);
    expect(await loadDerivedPublisherInvitation(absent.db, PLATFORM_ROUTING, REF)).toBeNull();
  });

  it("should return null without a D1 read when there is no stored pair", async () => {
    const { db, prepare } = publisherDb({ org_id: "org_kereru", org_name: "Kereru Power" });
    expect(await loadDerivedPublisherInvitation(db, PLATFORM_ROUTING, null)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("should return null without a D1 read on an owner-routed site", async () => {
    const { db, prepare } = publisherDb({ org_id: "org_kereru", org_name: "Kereru Power" });
    expect(await loadDerivedPublisherInvitation(db, resolveRfqRouting(KERERU), REF)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });
});
