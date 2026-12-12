"use client";

import type { ReactNode } from "react";
import ManufacturerManagement from "@/components/admin/ManufacturerManagement";
import QuoteMonitoring from "@/components/admin/QuoteMonitoring";
import DatasheetImport from "@/components/admin/DatasheetImport";
import ReviewQueue from "@/components/admin/ReviewQueue";
import VendorListingsTab from "@/components/admin/VendorListingsTab";
import ExpertRequestsAdmin from "@/components/admin/ExpertRequestsAdmin";
import DesignReviewOrdersAdmin from "@/components/admin/DesignReviewOrdersAdmin";
import UsageCountsAdmin from "@/components/admin/UsageCountsAdmin";
import StatementsAdmin from "@/components/admin/StatementsAdmin";
import CabinetCatalogTab from "@/components/admin/CabinetCatalogTab";
import ComponentCatalogTab from "@/components/admin/ComponentCatalogTab";
import AiFeedbackTab from "@/components/admin/AiFeedbackTab";
import AccountDeletionAdmin from "@/components/admin/AccountDeletionAdmin";
import PublicIssuesTab from "@/components/admin/PublicIssuesTab";
import TestimonialsAdmin from "@/components/admin/TestimonialsAdmin";

/**
 * The roles that can reach /admin-13 at all. AdminDashboardClient sets
 * authState='ready' only for these two (AdminDashboardClient.tsx:72), so a
 * registry entry can require no less than 'admin'. Narrowing the type here
 * instead of reusing UserRole is deliberate: it keeps the visibility rule a
 * two-case comparison and avoids a second copy of the five-role hierarchy in
 * src/lib/api/authorization.ts, which cannot be imported into a client
 * component (see spec §2).
 */
export type AdminTabRole = "admin" | "super_admin";

export type AdminTab =
  | "users"
  | "manufacturers"
  | "quotes"
  | "datasheets"
  | "review"
  | "vendor-listings"
  | "expert-requests"
  | "design-reviews"
  | "usage"
  | "statements"
  | "cabinets"
  | "components"
  | "ai-feedback"
  | "account-deletion"
  | "public-issues"
  | "testimonials";

/**
 * State the dashboard owns and a tab body may need. The Users panel is bound
 * to six useState values in AdminDashboardClient, so the client builds that
 * node and hands it in rather than lifting its state into the registry.
 */
export interface AdminTabContext {
  usersPanel: ReactNode;
}

export interface AdminTabDefinition {
  id: AdminTab;
  label: string;
  /** Minimum role. Every shipped tab is 'admin'; the field exists so a future
   *  super-admin-only tab is one word, not a new conditional. */
  requiredRole: AdminTabRole;
  /** A runtime feature gate: the tab is hidden unless its feature is enabled. */
  feature?: "statements" | "testimonials";
  render: (context: AdminTabContext) => ReactNode;
}

/** Declaration order IS tab-bar order. */
export const ADMIN_TABS: readonly AdminTabDefinition[] = [
  { id: "users", label: "Users", requiredRole: "admin", render: (ctx) => ctx.usersPanel },
  { id: "manufacturers", label: "Manufacturers", requiredRole: "admin", render: () => <ManufacturerManagement /> },
  { id: "quotes", label: "Quotes", requiredRole: "admin", render: () => <QuoteMonitoring /> },
  { id: "datasheets", label: "Datasheets", requiredRole: "admin", render: () => <DatasheetImport /> },
  { id: "review", label: "Review Queue", requiredRole: "admin", render: () => <ReviewQueue /> },
  { id: "vendor-listings", label: "Vendor Listings", requiredRole: "admin", render: () => <VendorListingsTab /> },
  { id: "expert-requests", label: "Expert Requests", requiredRole: "admin", render: () => <ExpertRequestsAdmin /> },
  { id: "design-reviews", label: "Orders", requiredRole: "admin", render: () => <DesignReviewOrdersAdmin /> },
  { id: "usage", label: "Usage", requiredRole: "admin", render: () => <UsageCountsAdmin /> },
  { id: "statements", label: "Statements", requiredRole: "admin", feature: "statements", render: () => <StatementsAdmin /> },
  { id: "cabinets", label: "Cabinets", requiredRole: "admin", render: () => <CabinetCatalogTab /> },
  { id: "components", label: "Components", requiredRole: "admin", render: () => <ComponentCatalogTab /> },
  { id: "ai-feedback", label: "AI Feedback", requiredRole: "admin", render: () => <AiFeedbackTab /> },
  { id: "account-deletion", label: "Delete account", requiredRole: "admin", render: () => <AccountDeletionAdmin /> },
  { id: "public-issues", label: "Public issues", requiredRole: "admin", render: () => <PublicIssuesTab /> },
  { id: "testimonials", label: "Testimonials", requiredRole: "admin", feature: "testimonials", render: () => <TestimonialsAdmin /> },
];

/** The default active tab. Matches the pre-refactor useState<AdminTab>("users"). */
export const DEFAULT_ADMIN_TAB: AdminTab = "users";

/**
 * Tabs visible to `role`. Today this returns all ten for both roles — the
 * dashboard is unreachable below 'admin' — so it is behaviour-preserving by
 * construction. It is a real filter, not decoration: a 'super_admin' entry
 * would be excluded for a plain admin.
 */
export function visibleAdminTabs(
  role: AdminTabRole,
  enabled: ReadonlySet<string> = new Set(),
): AdminTabDefinition[] {
  return ADMIN_TABS.filter((tab) => isAdminTabVisible(tab, role, enabled));
}

/** Exported so a test can exercise it against a super_admin-only entry —
 *  ADMIN_TABS has none, and re-typing this expression in a test file would
 *  prove only that the copy discriminates. */
export function isAdminTabVisible(
  tab: AdminTabDefinition,
  role: AdminTabRole,
  enabled: ReadonlySet<string> = new Set(),
): boolean {
  if (tab.feature && !enabled.has(tab.feature)) return false;
  return tab.requiredRole === "admin" || role === "super_admin";
}
