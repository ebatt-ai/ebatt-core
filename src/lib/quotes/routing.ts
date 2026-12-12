/**
 * RFQ routing (MT-P1A-S2, EBATT-659; ADR-047 rule 4). Phase 1A rule: an RFQ submitted on a
 * site whose owner organisation holds C2 (Distributor) or C3 (Integrator) is owner-routed —
 * one invitation to the owner, no platform-wide matching. Every other site, including
 * ebatt.ai, keeps the legacy platform match. Derived from stored state (tenants.owner_org_id
 * + active capability_grants) until channel_policies (M7, mt-p3) store the mode explicitly;
 * this module is the only place that decides.
 */
import { CAPABILITIES, OPERATOR_ORG_ID, type Capability } from "@/lib/orgs/types";
import type { D1Database } from "@/lib/cloudflare-types";

/** How the invitee takes part (docs/multi-tenancy/02-DOMAIN-MODEL.md:92 "as"). Phase 1A writes only "prime". */
export const INVITATION_ROLES = ["prime", "supplier"] as const;
/** See {@link INVITATION_ROLES}. */
export type InvitationRole = (typeof INVITATION_ROLES)[number];

/** Why the invitation exists. Phase 1A: `site_owner`; MT-C1-S4B: `selected_publisher` (08 §3.3);
 *  MT-T1-S1 (EBATT-684): `derived_from_publisher` for the origin system's publisher of a derived design. */
export const INVITATION_REASONS = ["site_owner", "selected_publisher", "derived_from_publisher"] as const;
/** See {@link INVITATION_REASONS}. */
export type InvitationReason = (typeof INVITATION_REASONS)[number];

/** The invitation lifecycle (spec A7: this is NOT a copy of the junction table's vocabularies). */
export const INVITATION_STATUSES = [
  "pending", "sent", "viewed", "accepted", "declined", "expired",
] as const;
/** See {@link INVITATION_STATUSES}. */
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** How an RFQ is routed: legacy platform matching, site-owner only, or the picked system's publisher. */
export const RFQ_ROUTING_MODES = ["platform", "owner_only", "publisher_routed"] as const;
/** See {@link RFQ_ROUTING_MODES}. */
export type RfqRoutingMode = (typeof RFQ_ROUTING_MODES)[number];

/** A stored invitation row (timestamps omitted, like Organisation/Membership in src/lib/orgs/types.ts). */
export interface RfqInvitation {
  id: string;
  rfqId: string;
  inviteeOrgId: string;
  role: InvitationRole;
  reason: InvitationReason;
  status: InvitationStatus;
  slaDeadline: number | null;
}

/** What one D1 read returns for a site's owner organisation. */
export interface SiteOwnerFacts {
  orgId: string | null;
  /** organisations.name of the active owner; null when there is none. A1's match summary names it. */
  orgName: string | null;
  capabilities: Capability[];
}

/** The routing decision for one site (exactly the spec §4.1 shape). */
export interface RoutingDecision {
  mode: RfqRoutingMode;
  inviteeOrgId: string | null;
  reason: InvitationReason | null;
}

/** The mode every site without an owner organisation uses. Frozen: it is returned by reference. */
export const PLATFORM_ROUTING: RoutingDecision = Object.freeze({
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
});

/** C2 Distributor or C3 Integrator: the grants that make a site owner-routed (ADR-045). */
export const OWNER_ROUTED_CAPABILITIES: readonly Capability[] = ["C2", "C3"];

/** Narrowed owner-routed decision, so the writer never needs a non-null assertion. */
export type OwnerRouting = RoutingDecision & {
  mode: "owner_only";
  inviteeOrgId: string;
  reason: InvitationReason;
};

/** The Phase 1A rule. An operator-owned site is never owner-routed: ebatt.ai is unchanged. */
export function resolveRfqRouting(owner: SiteOwnerFacts): RoutingDecision {
  if (owner.orgId === null || owner.orgId === OPERATOR_ORG_ID) return PLATFORM_ROUTING;
  if (!owner.capabilities.some((c) => OWNER_ROUTED_CAPABILITIES.includes(c))) return PLATFORM_ROUTING;
  return { mode: "owner_only", inviteeOrgId: owner.orgId, reason: "site_owner" };
}

export function isOwnerRouted(decision: RoutingDecision): decision is OwnerRouting {
  return decision.mode === "owner_only" && decision.inviteeOrgId !== null && decision.reason !== null;
}

/** Either invitation path: exactly one invitee, no platform-wide matching. */
export type InvitationRouting = RoutingDecision & {
  mode: "owner_only" | "publisher_routed";
  inviteeOrgId: string;
  reason: InvitationReason;
};

export function isInvitationRouted(decision: RoutingDecision): decision is InvitationRouting {
  return decision.mode !== "platform" && decision.inviteeOrgId !== null && decision.reason !== null;
}

/** The picked standard system's publisher, when that org is active. */
export interface PublisherFacts {
  orgId: string | null;
  orgName: string | null;
}

export const NO_PUBLISHER: PublisherFacts = Object.freeze({ orgId: null, orgName: null });

/** ADR-047 rule 4 first, then the selected publisher; a custodian row keeps the site's decision. */
export function resolvePublisherRouting(
  site: RoutingDecision,
  publisher: PublisherFacts,
): RoutingDecision {
  if (isOwnerRouted(site)) return site;
  if (publisher.orgId === null || publisher.orgId === OPERATOR_ORG_ID) return site;
  return { mode: "publisher_routed", inviteeOrgId: publisher.orgId, reason: "selected_publisher" };
}

/** The stored pair plus the RFQ's create time — the A12 anti-id-reuse guard's input. */
export interface StoredStandardSystemRef {
  id: number;
  version: number;
  /** quote_requests.created_at, unix seconds. */
  rfqCreatedAt: number;
}

/** Null unless BOTH stored columns are set; `rfqCreatedAt` is read only when they are. */
export function toStoredStandardSystemRef(
  id: number | null,
  version: number | null,
  rfqCreatedAt: number,
): StoredStandardSystemRef | null {
  return id === null || version === null ? null : { id, version, rfqCreatedAt };
}

/** Source types whose RFQ derives from an escalated design. Literal repeated from EQUIPMENT_SOURCE_TYPE
 *  (src/lib/quotes/equipment-rfq.ts:21): importing that module would pull 3D geometry into routing. */
export const DERIVED_DESIGN_SOURCE_TYPES: readonly string[] = ["equipment_rack"];

/** selected: the DCSC picked the system (EBATT-679). derived: a design started from it (EBATT-684).
 *  Tolerates a missing column value: route tests build partial quote fixtures. */
export function standardSystemRelation(
  sourceType: string | null | undefined,
): "selected" | "derived" | null {
  // Literal repeated from STANDARD_SYSTEM_SOURCE_TYPE (standard-system.ts:11) for the same reason.
  if (sourceType === "dcsc_configurator") return "selected";
  if (sourceType != null && DERIVED_DESIGN_SOURCE_TYPES.includes(sourceType)) return "derived";
  return null;
}

// --- Sprint 3: the one D1 read (same shape as src/lib/orgs/queries.ts FACTS_SQL) ---

interface SiteOwnerRow {
  org_id: string | null;
  org_name: string | null;
  capabilities: string | null;
}

// A4: the inner join with organisations.status = 'active' is the rule. A NULL owner
// (ethospower), an unknown tenant or a suspended owner produces no row -> orgId null ->
// PLATFORM_ROUTING. The capability subquery is the FACTS_SQL predicate exactly.
const SITE_OWNER_SQL = `SELECT t.owner_org_id AS org_id, o.name AS org_name,
       (SELECT group_concat(g.capability) FROM capability_grants g
         WHERE g.org_id = t.owner_org_id AND g.status = 'active') AS capabilities
  FROM tenants t
  JOIN organisations o ON o.id = t.owner_org_id AND o.status = 'active'
 WHERE t.id = ?1`;

/** The site's owner org and its ACTIVE capabilities. Errors propagate: the route fails closed. */
export async function loadSiteOwnerFacts(db: D1Database, siteId: string): Promise<SiteOwnerFacts> {
  const row = await db.prepare(SITE_OWNER_SQL).bind(siteId).first<SiteOwnerRow>();
  const caps = (row?.capabilities ?? "").split(",");
  return {
    orgId: row?.org_id ?? null,
    orgName: row?.org_name ?? null,
    capabilities: CAPABILITIES.filter((c): c is Capability => caps.includes(c)),
  };
}

export async function loadRfqRoutingDecision(
  db: D1Database,
  siteId: string,
): Promise<RoutingDecision> {
  return resolveRfqRouting(await loadSiteOwnerFacts(db, siteId));
}

// A12: the pair is a stored snapshot. Since EBATT-717 no writer deletes a dc_systems row and an id is
// never reissued (SQLite assigns max(rowid) + 1 and the maximum never falls), so an id always names the
// same system; the version names the exact row. The RFQ's create time remains the guard: only a row that
// already existed when the RFQ was created can be the publisher it names. Any status — the RFQ names the
// version the buyer saw, even if it was superseded since.
const STANDARD_SYSTEM_PUBLISHER_SQL = `SELECT d.publisher_org_id AS org_id, o.name AS org_name
  FROM dc_systems d
  JOIN organisations o ON o.id = d.publisher_org_id AND o.status = 'active'
 WHERE d.id = ?1 AND d.version = ?2 AND d.created_at <= datetime(?3, 'unixepoch')`;

interface PublisherRow {
  org_id: string;
  org_name: string | null;
}

/** The stored row's publisher, or NO_PUBLISHER when the row is gone, re-used, mismatched or the org
 *  is not active. Errors propagate: the caller fails closed. */
export async function loadStandardSystemPublisher(
  db: D1Database,
  ref: StoredStandardSystemRef,
): Promise<PublisherFacts> {
  const row = await db
    .prepare(STANDARD_SYSTEM_PUBLISHER_SQL)
    .bind(ref.id, ref.version, ref.rfqCreatedAt)
    .first<PublisherRow>();
  return row ? { orgId: row.org_id, orgName: row.org_name } : NO_PUBLISHER;
}

/** ADR-055 decision 3: the origin system's publisher, invited beside the buyer's own matches. */
export interface DerivedPublisherInvitation {
  inviteeOrgId: string;
  reason: "derived_from_publisher";
  publisherName: string | null;
}

/** Null when there is no ref, the site is owner-routed (ADR-047 rule 4 first, as
 *  resolvePublisherRouting), or the publisher is the custodian or inactive (loadStandardSystemPublisher,
 *  A12 guard included). No D1 read when the ref is null. Errors propagate. */
export async function loadDerivedPublisherInvitation(
  db: D1Database,
  site: RoutingDecision,
  ref: StoredStandardSystemRef | null,
): Promise<DerivedPublisherInvitation | null> {
  if (ref === null || isOwnerRouted(site)) return null;
  const publisher = await loadStandardSystemPublisher(db, ref);
  if (publisher.orgId === null || publisher.orgId === OPERATOR_ORG_ID) return null;
  return { inviteeOrgId: publisher.orgId, reason: "derived_from_publisher", publisherName: publisher.orgName };
}

/** The client-facing routing block both the match preview and the submit response carry (A1, A12). */
export type RfqRoutingBlock = RoutingDecision & {
  siteOwnerName: string | null;
  publisherName: string | null;
  /** EBATT-684: the origin system's publisher, on a derived RFQ's platform block only. */
  derivedPublisherName?: string | null;
};

/** Build the block from the read facts and the rule's decision. Each name is non-null only on its
 *  own path, so a platform block never advertises the operator as an "owner" or a publisher. */
export function describeRfqRouting(
  owner: SiteOwnerFacts,
  decision: RoutingDecision,
  publisher: PublisherFacts = NO_PUBLISHER,
): RfqRoutingBlock {
  return {
    ...decision,
    siteOwnerName: decision.mode === "owner_only" ? owner.orgName : null,
    publisherName: decision.mode === "publisher_routed" ? publisher.orgName : null,
  };
}

/** Upgrade a site block to publisher routing when the RFQ names a non-custodian standard system.
 *  Returns the input block by reference when nothing changes (owner-routed, no system, custodian,
 *  suspended org, re-used id). */
export async function applyPublisherRouting(
  db: D1Database,
  block: RfqRoutingBlock,
  ref: StoredStandardSystemRef | null,
): Promise<RfqRoutingBlock> {
  if (ref === null || isOwnerRouted(block)) return block;
  const publisher = await loadStandardSystemPublisher(db, ref);
  const decision = resolvePublisherRouting(block, publisher);
  if (decision.mode !== "publisher_routed") return block;
  return { ...decision, siteOwnerName: null, publisherName: publisher.orgName };
}

/** The one filtersSummary sentence both match and submit use on the publisher path. */
export function publisherRoutingSummary(publisherName: string | null): string {
  return (
    `Publisher routing: this request goes to ${publisherName ?? "the publisher"}, ` +
    "the publisher of the selected standard system; platform-wide matching was not run"
  );
}

export const PLATFORM_ROUTING_BLOCK: RfqRoutingBlock = Object.freeze({
  ...PLATFORM_ROUTING,
  siteOwnerName: null,
  publisherName: null,
});
