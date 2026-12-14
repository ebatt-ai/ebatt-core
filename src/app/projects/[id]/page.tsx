/**
 * Project landing page — server wrapper (EBATT-211 Phase 2).
 * Auth-gates via ebatt_session cookie → resolves userId via getSession() →
 * loads the user-scoped ProjectContext (natural 404 via getProjectContext
 * user filter) → pre-fetches all design packages for the project.
 *
 * force-dynamic avoids opennextjs-cloudflare CDN 1-year caching of auth-gated pages.
 * EBATT-534 Sprint 3: the auth + ownership gate moved to ./load-owned-project.ts (run first by ./layout.tsx).
 */
import { loadOwnedProject } from "./load-owned-project";
import { getPackagesByProject } from "@/lib/design-package/package-queries";
import { getQuotesByProject, type ProjectQuoteSummary } from "@/lib/quotes/queries";
import {
  getDocumentsByProjectForCard,
  type DocumentsCardRow,
} from "@/lib/doc-register/queries";
import {
  getUpgradablePackageItems,
  isWithinRegenerationWindow,
} from "@/lib/packages/queries";
import { getCreditBalance } from "@/lib/credits/manager";
import {
  getMostRecentExpertRequestForProject,
  type ExpertRequestSummary,
} from "@/lib/expert/queries";
import { getSelectedBatteryReviewStatus } from "@/lib/batteries/review-status-lookup";
import type { BatteryReviewState } from "@/lib/batteries/review-caveat";
import { getDesignReviewOffer } from "@/lib/design-review/offer";
import ProjectPageClient from "./ProjectPageClient";
import { brandPageMetadata, getRequestTenantBrand } from "@/lib/tenant/brand";
import { pageMetadata } from "@/lib/seo/metadata";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title: "Project | eBatt.ai",
  description:
    "Project landing page — design packages, stage, and AI Assistant shortcut.",
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
// EBATT-995: the page declares noindex and no canonical (signed-in page).
export async function generateMetadata(): Promise<Metadata> {
  const page = { ...PAGE_METADATA, ...(await pageMetadata({ index: false })) };
  return brandPageMetadata(page, await getRequestTenantBrand(), "Project");
}

export default async function ProjectPage(props: {
  params: Promise<{ id: string }>;
}): Promise<React.ReactElement> {
  const { id } = await props.params;

  // EBATT-534 Sprint 3: the gate lives in ./load-owned-project.ts and runs first
  // in ./layout.tsx; this call returns the layout's request-cached result.
  const { db, authResult, project, scope } = await loadOwnedProject(id);

  // EBATT-498 Sprint 2: independent reads, ONE round instead of one by one
  // (seven then, eight since EBATT-719 Sprint 1).
  // Each promise keeps the catch that previously wrapped its await, so a
  // rejection degrades that one value to its documented fallback and cannot take
  // the other seven with it. Attaching each catch INSIDE its array element — not
  // around the Promise.all — is also what prevents an unhandled rejection when
  // Promise.all short-circuits on a getPackagesByProject rejection while the
  // other seven are still in flight. Do not "simplify" it to one outer catch.
  // Promise.all is safe despite the name: only getPackagesByProject can still
  // reject, and its rejection already 500'd this page before the change
  // (semantics preserved — see the unit suite's T5).
  // Precedent for parallel D1 reads in a server page: src/app/manufacturer/listings/page.tsx:46-50.
  const [
    packages,
    quotes,
    documents,
    upgradableCount,
    regenerationWindow,
    creditsRemaining,
    expertRequest,
    batteryReviewStatus,
  ] = await Promise.all([
    getPackagesByProject(db, id),

    // EBATT-213 Sprint 3 Fallback C: if getQuotesByProject raises, degrade to []
    // so the project page still renders rather than 500ing.
    getQuotesByProject(db, id, scope).catch(
      () => [] as ProjectQuoteSummary[],
    ),

    // EBATT-214 Sprint 4: pre-fetch documents for the DocumentsCard.
    // Same fallback-to-[] pattern as quotes — card renders empty state if
    // the query fails rather than 500ing the whole project page.
    getDocumentsByProjectForCard(db, authResult.tenantId, id, { limit: 50 }).catch(
      () => [] as DocumentsCardRow[],
    ),

    // EBATT-215 Sprint 6: pre-fetch upgrade state for the DocumentsCard header
    // button and per-row regenerate action. All three fall back safely so a
    // transient query failure does not 500 the project page (same pattern as
    // quotes + documents above).
    getUpgradablePackageItems({
      db,
      tenantId: authResult.tenantId,
      projectId: id,
      userId: authResult.user.id,
    })
      .then((drafts) => drafts.length)
      .catch(() => 0),

    isWithinRegenerationWindow({
      db,
      userId: authResult.user.id,
      projectId: id,
    }).catch(() => ({ within: false, daysRemaining: 0 })),

    // EBATT-BUGFIX-357: carry "unknown" (null) through the prop chain so the
    // Ask-an-Expert UI gate fails OPEN on an error/null SSR balance read instead
    // of coercing it to 0 (which false-blocks a credited account). getCreditBalance
    // returns an object on success (incl. {total_credits:0} for no-rows, a KNOWN 0)
    // and null only on a thrown error, so `bal ? … : null` maps error→unknown while
    // preserving a genuine 0 as a known 0. The server 402 remains the authoritative gate.
    getCreditBalance(authResult.user.id, { DB: db })
      .then((bal) => (bal ? bal.total_credits : null))
      .catch(() => null),

    // EBATT-225 Sprint 4: prefetch most-recent open/answered expert request
    // for this project + user so the AskAnExpertCard can render its three
    // states (ready/pending/in-progress/answered) without a client round-trip.
    getMostRecentExpertRequestForProject(
      db,
      authResult.tenantId,
      authResult.user.id,
      id,
    ).catch(() => null as ExpertRequestSummary | null),

    // EBATT-719 Sprint 1: the selected catalogue battery's review status, read now and never stored.
    // A project with no catalogue battery short-circuits inside the helper, so no D1 read is spent.
    getSelectedBatteryReviewStatus({ DB: db }, authResult.tenantId, project.selectedBattery?.batteryId)
      .catch(() => null as BatteryReviewState | null),
  ]);

  // EBATT-882: a synchronous, non-D1 read, deliberately outside the Promise.all above.
  const reviewedDesignOn = getDesignReviewOffer().onSale;

  return (
    <ProjectPageClient
      project={project}
      packages={packages}
      quotes={quotes}
      documents={documents}
      upgradableCount={upgradableCount}
      regenerationWindow={regenerationWindow}
      creditsRemaining={creditsRemaining}
      expertRequest={expertRequest}
      batteryReviewStatus={batteryReviewStatus}
      reviewedDesignOn={reviewedDesignOn}
    />
  );
}
