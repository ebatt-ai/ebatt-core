/**
 * POST /api/v1/quotes/:id/match — Preview manufacturer matches for a quote.
 * Returns matching manufacturers without sending emails (Sprint 5 handles send).
 */
import { NextRequest } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getQuoteRequestById } from "@/lib/quotes/queries";
import {
  buildMatchCriteriaFromQuote,
  matchManufacturersForQuote,
  type MatchCriteria,
  type MatchManufacturersOutput,
} from "@/lib/quotes/matching";
import {
  applyPublisherRouting,
  describeRfqRouting,
  isInvitationRouted,
  isOwnerRouted,
  loadDerivedPublisherInvitation,
  loadSiteOwnerFacts,
  publisherRoutingSummary,
  resolveRfqRouting,
  standardSystemRelation,
  toStoredStandardSystemRef,
  type DerivedPublisherInvitation,
  type RfqRoutingBlock,
} from "@/lib/quotes/routing";
import {
  siteVendorOnlyRefusal,
  siteVendorRefusalResponse,
} from "@/lib/quotes/site-vendor-scope";
import { tenantSiteSettings } from "@/lib/tenant/site-settings";
import { projectScope } from "@/lib/data/project-scope";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// Statuses eligible for matching preview
const MATCHABLE_STATUSES = new Set(["draft", "submitted"]);

/** Platform matching; a derived design (EBATT-684) also names the origin publisher submit invites. */
async function platformMatch(
  db: D1Database,
  criteria: MatchCriteria,
  routing: RfqRoutingBlock,
  derived: DerivedPublisherInvitation | null,
): Promise<MatchManufacturersOutput & { routing: RfqRoutingBlock }> {
  const platform = await matchManufacturersForQuote(db, criteria);
  if (derived === null) return { ...platform, routing };
  return {
    ...platform,
    filtersSummary:
      `${platform.filtersSummary} The publisher of the standard system this design started from, ` +
      `${derived.publisherName ?? "the publisher"}, is also invited.`,
    routing: { ...routing, derivedPublisherName: derived.publisherName },
  };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")] as
      | { env: Env }
      | undefined;
    const db = env?.env?.DB;
    if (!db) {
      return apiError("internal_error", "Database unavailable", {
        status: 500,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env.env as never);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { id } = await params;
    // Read mode: the preview writes nothing, so a `viewer` with `team` access may see it
    // (EBATT-681); submit stays write-gated.
    const quote = await getQuoteRequestById(db, id, projectScope(auth.context));

    if (!quote) {
      return apiError("validation_error", "Quote request not found", {
        status: 404,
        requestId,
      });
    }

    if (!MATCHABLE_STATUSES.has(quote.status)) {
      return apiError(
        "validation_error",
        `Cannot match manufacturers for quote in '${quote.status}' status`,
        { status: 409, requestId },
      );
    }

    const tenant = requestTenant(auth);
    const owner = await loadSiteOwnerFacts(db, tenant.id);
    const siteDecision = resolveRfqRouting(owner);
    // EBATT-896 (BS_S3): refuse the preview rather than advertise platform-wide manufacturers.
    if (siteVendorOnlyRefusal(tenantSiteSettings(tenant), siteDecision)) {
      return siteVendorRefusalResponse(requestId, tenant.id, "match");
    }
    // EBATT-679: a non-custodian standard system's publisher replaces platform matching; the
    // site owner still wins (ADR-047 rule 4). `?? null` keeps partial-row mocks working.
    // EBATT-684: only a *selected* (dcsc_configurator) RFQ is publisher-routed; a derived design
    // keeps platform matching and merely adds the origin publisher to the invite list.
    const ref = toStoredStandardSystemRef(
      quote.standardSystemId ?? null,
      quote.standardSystemVersion ?? null,
      quote.createdAt,
    );
    const relation = standardSystemRelation(quote.sourceType);
    const routingBlock = await applyPublisherRouting(
      db,
      describeRfqRouting(owner, siteDecision),
      relation === "selected" ? ref : null,
    );
    const derived =
      relation === "derived" && !isInvitationRouted(routingBlock)
        ? await loadDerivedPublisherInvitation(db, routingBlock, ref)
        : null;

    // Same builder as submit (EBATT-646), so the preview lists exactly the
    // vendors a submit writes RFQ rows for, vendor-type scope included (EBATT-325).
    // Not called at all on the owner- or publisher-routed path: the preview must not
    // advertise platform-wide manufacturers for an RFQ that goes to one invitee (A1).
    const criteria = buildMatchCriteriaFromQuote(quote);

    const result = isOwnerRouted(routingBlock)
      ? {
          matches: [],
          totalCandidates: 0,
          filtersSummary:
            `Site-owner routing: this request goes to ${owner.orgName ?? "the site owner"}; ` +
            "platform-wide matching was not run",
          routing: routingBlock,
        }
      : routingBlock.mode === "publisher_routed"
        ? {
            matches: [],
            totalCandidates: 0,
            filtersSummary: publisherRoutingSummary(routingBlock.publisherName),
            routing: routingBlock,
          }
        : await platformMatch(db, criteria, routingBlock, derived);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-040",
      requestId,
      responseTimeMs,
    });
  } catch (err) {
    return apiError(
      "internal_error",
      `Match failed: ${err instanceof Error ? err.message : String(err)}`,
      { status: 500, requestId },
    );
  }
}
