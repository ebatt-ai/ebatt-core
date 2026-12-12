/**
 * Organisations, memberships, capability grants (MT-P1A-S1, EBATT-651; ADR-044, ADR-045) and
 * organisation invitations (MT-P1B-S1, EBATT-669; migration 0089).
 * The vocabularies live here, not in SQL CHECKs (migration 0086 header; house rule of
 * migration 0081). Organisation, Membership, CapabilityGrant and OrgInvitation mirror the
 * schema/definitions.json $defs of the same names (types-schema-parity.test.ts).
 */

/** Organisation kinds: a business actor, a person's workspace, or the platform operator (ADR-044 rule 1). */
export const ORG_KINDS = ["business", "personal", "operator"] as const;
/** See {@link ORG_KINDS}. */
export type OrgKind = (typeof ORG_KINDS)[number];

/** Organisation lifecycle states. */
export const ORG_STATUSES = ["active", "suspended"] as const;
/** See {@link ORG_STATUSES}. */
export type OrgStatus = (typeof ORG_STATUSES)[number];

/** Membership roles within an organisation. */
export const MEMBERSHIP_ROLES = ["owner", "admin", "member", "viewer"] as const;
/** See {@link MEMBERSHIP_ROLES}. */
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

/** How much of an org's project data a member may see. */
export const PROJECT_ACCESS_LEVELS = ["own", "team", "all"] as const;
/** See {@link PROJECT_ACCESS_LEVELS}. */
export type ProjectAccess = (typeof PROJECT_ACCESS_LEVELS)[number];

/** How a membership came to exist. */
export const MEMBERSHIP_SOURCES = ["backfill", "signup", "vendor_join", "operator", "invitation"] as const;
/** See {@link MEMBERSHIP_SOURCES}. */
export type MembershipSource = (typeof MEMBERSHIP_SOURCES)[number];

/** ADR-045: C1 Publisher … C8 Specifier. */
export const CAPABILITIES = ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8"] as const;
/** See {@link CAPABILITIES}. */
export type Capability = (typeof CAPABILITIES)[number];

/** Capability grant lifecycle states. */
export const GRANT_STATUSES = ["pending", "active", "suspended"] as const;
/** See {@link GRANT_STATUSES}. */
export type GrantStatus = (typeof GRANT_STATUSES)[number];

/** org_invitations lifecycle (migration 0089). An expired row stays "pending"; expiry is read from expires_at. */
export const INVITATION_STATUSES = ["pending", "accepted", "revoked"] as const;
/** See {@link INVITATION_STATUSES}. */
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** The operator organisation (migration 0086). Its members are operator staff (ADR-044 rule 3). */
export const OPERATOR_ORG_ID = "org_ebatt";

/** An organisations row (timestamps omitted). */
export interface Organisation {
  id: string;
  slug: string;
  kind: OrgKind;
  name: string;
  country: string | null;
  businessNumber: string | null;
  status: OrgStatus;
  /** Set only when kind is "personal". */
  personalUserId: string | null;
}

/** A memberships row (timestamp omitted). */
export interface Membership {
  userId: string;
  orgId: string;
  role: MembershipRole;
  projectAccess: ProjectAccess;
  canSeeCost: boolean;
  source: MembershipSource;
  /** users.id of the operator who made the change; null = system. */
  createdBy: string | null;
}

/** A capability_grants row (timestamps omitted). */
export interface CapabilityGrant {
  orgId: string;
  capability: Capability;
  status: GrantStatus;
  grantedBy: string | null;
  evidenceDocId: string | null;
}

/** An org_invitations row (created_at/updated_at omitted). Mirrors schema $defs.OrgInvitation. */
export interface OrgInvitation {
  id: string;
  orgId: string;
  /** Lower-cased at write. */
  email: string;
  role: MembershipRole;
  projectAccess: ProjectAccess;
  status: InvitationStatus;
  invitedBy: string | null;
  acceptedBy: string | null;
  expiresAt: string;
}

/** One member as GET /api/v1/orgs/current/members returns it. */
export interface OrgMemberView {
  userId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: MembershipRole;
  projectAccess: ProjectAccess;
  source: MembershipSource;
  joinedAt: string;
}

/** One pending invitation as the members list returns it. */
export interface OrgInvitationView {
  id: string;
  email: string;
  role: MembershipRole;
  projectAccess: ProjectAccess;
  expiresAt: string;
  expired: boolean;
}

/** The identity fields of an organisation, as the read layer returns them. */
export type OrgSummary = Pick<Organisation, "id" | "slug" | "kind" | "name">;

/** One membership of the user in an ACTIVE organisation, with that org's active grants. */
export interface MembershipFact {
  org: OrgSummary;
  role: MembershipRole;
  projectAccess: ProjectAccess;
  canSeeCost: boolean;
  capabilities: Capability[];
}

/** What one D1 read returns for a user on a site (loadActorFacts). */
export interface ActorFacts {
  memberships: MembershipFact[];
  /** tenants.owner_org_id of the site; null when the site has none (ethospower) or is unknown. */
  siteOwnerOrgId: string | null;
  /** user_sessions.acting_org_id of the request's session; absent/null = not chosen (API key, no session). */
  actingOrgId?: string | null;
}

/** One org the caller may act as (GET /api/v1/orgs). */
export interface SwitchableOrg {
  org: OrgSummary;
  role: MembershipRole;
  acting: boolean;
}
