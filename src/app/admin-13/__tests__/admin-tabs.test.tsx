// @vitest-environment jsdom
/**
 * EBATT-472 Sprint 2 — pins the tab registry's shape (Sprint 1 pins the
 * rendered shell). Ids/labels are hardcoded, not derived from ADMIN_TABS: a
 * pin that imports the value it pins asserts nothing. The zero-prop
 * panels are stubbed — importing admin-tabs pulls their module graph in.
 * EBATT-480 Sprint 6 added the ninth entry (ai-feedback); its panel fetches on
 * mount, so its stub is load-bearing, not decoration.
 * EBATT-580 Sprint 1 added the tenth entry (components); its panel fetches on
 * mount, so it is stubbed too.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/admin/ManufacturerManagement", () => ({ default: () => null }));
vi.mock("@/components/admin/QuoteMonitoring", () => ({ default: () => null }));
vi.mock("@/components/admin/DatasheetImport", () => ({ default: () => null }));
vi.mock("@/components/admin/ReviewQueue", () => ({ default: () => null }));
vi.mock("@/components/admin/VendorListingsTab", () => ({ default: () => null }));
vi.mock("@/components/admin/ExpertRequestsAdmin", () => ({ default: () => null }));
vi.mock("@/components/admin/DesignReviewOrdersAdmin", () => ({ default: () => null }));
vi.mock("@/components/admin/UsageCountsAdmin", () => ({ default: () => null }));
vi.mock("@/components/admin/StatementsAdmin", () => ({ default: () => null }));
vi.mock("@/components/admin/CabinetCatalogTab", () => ({ default: () => null }));
vi.mock("@/components/admin/ComponentCatalogTab", () => ({ default: () => null }));
vi.mock("@/components/admin/AiFeedbackTab", () => ({ default: () => null }));
vi.mock("@/components/admin/AccountDeletionAdmin", () => ({ default: () => null }));
// EBATT-951 Sprint 6 — the fifteenth tab. Its panel fetches on mount, so the stub is load-bearing.
vi.mock("@/components/admin/PublicIssuesTab", () => ({ default: () => null }));
// EBATT-967 Sprint 4 — the sixteenth tab. Its panel fetches on mount, so the stub is load-bearing.
vi.mock("@/components/admin/TestimonialsAdmin", () => ({ default: () => null }));

import {
  ADMIN_TABS,
  DEFAULT_ADMIN_TAB,
  isAdminTabVisible,
  visibleAdminTabs,
  type AdminTabContext,
  type AdminTabDefinition,
} from "@/app/admin-13/admin-tabs";

const EXPECTED_IDS = [
  "users",
  "manufacturers",
  "quotes",
  "datasheets",
  "review",
  "vendor-listings",
  "expert-requests",
  "design-reviews",
  "usage",
  "statements",
  "cabinets",
  "components",
  "ai-feedback",
  "account-deletion",
  "public-issues",
  "testimonials",
];

const EXPECTED_LABELS = [
  "Users",
  "Manufacturers",
  "Quotes",
  "Datasheets",
  "Review Queue",
  "Vendor Listings",
  "Expert Requests",
  "Orders",
  "Usage",
  "Statements",
  "Cabinets",
  "Components",
  "AI Feedback",
  "Delete account",
  "Public issues",
  "Testimonials",
];

describe("admin tab registry", () => {
  it("should declare exactly the sixteen shipped tabs in bar order", () => {
    expect(ADMIN_TABS).toHaveLength(16);
    expect(ADMIN_TABS.map((tab) => tab.id)).toEqual(EXPECTED_IDS);
    expect(ADMIN_TABS.map((tab) => tab.id).at(-1)).toBe("testimonials");
    expect(DEFAULT_ADMIN_TAB).toBe("users");
  });

  it("should carry the shipped labels, including where id differs from label", () => {
    expect(ADMIN_TABS.map((tab) => tab.label)).toEqual(EXPECTED_LABELS);
  });

  it("should have unique ids and require only 'admin' on every entry", () => {
    expect(new Set(ADMIN_TABS.map((tab) => tab.id)).size).toBe(16);
    for (const tab of ADMIN_TABS) {
      expect(tab.requiredRole).toBe("admin");
    }
  });

  const VISIBLE_IDS = EXPECTED_IDS.filter(
    (id) => id !== "statements" && id !== "testimonials",
  );

  it("should return the fourteen enabled tabs in declaration order for both roles", () => {
    expect(visibleAdminTabs("admin").map((tab) => tab.id)).toEqual(VISIBLE_IDS);
    expect(visibleAdminTabs("super_admin").map((tab) => tab.id)).toEqual(
      VISIBLE_IDS,
    );
  });

  it("should show the statements tab only when its feature is enabled", () => {
    expect(visibleAdminTabs("admin", new Set(["statements"]))).toHaveLength(15);
    expect(visibleAdminTabs("admin").map((tab) => tab.id)).not.toContain("statements");
  });

  it("should show the testimonials tab only when its feature is enabled", () => {
    expect(visibleAdminTabs("admin").map((tab) => tab.id)).not.toContain("testimonials");
    expect(visibleAdminTabs("admin", new Set(["testimonials"])).map((tab) => tab.id)).toContain(
      "testimonials",
    );
    expect(visibleAdminTabs("admin", new Set(["testimonials"]))).toHaveLength(15);
    expect(visibleAdminTabs("admin", new Set(["statements", "testimonials"]))).toHaveLength(16);
  });

  it("should render the AI Feedback panel without an AdminTabContext", () => {
    // EBATT-480 Sprint 6 case 4: AiFeedbackTab is a zero-prop default export,
    // so the registry entry's render() must ignore the context it is handed.
    const tab = ADMIN_TABS.find((entry) => entry.id === "ai-feedback");
    expect(tab).toBeDefined();
    if (!tab) return;
    expect(tab.render({} as AdminTabContext)).not.toBeNull();
  });

  it("should hide a super_admin-only entry from a plain admin", () => {
    // Local fixture, never inserted into ADMIN_TABS; reuses an existing id
    // because AdminTab has no spare member. Only requiredRole matters here.
    const superAdminOnly: AdminTabDefinition = {
      id: "cabinets",
      label: "Future",
      requiredRole: "super_admin",
      render: () => null,
    };
    expect(isAdminTabVisible(superAdminOnly, "admin")).toBe(false);
    expect(isAdminTabVisible(superAdminOnly, "super_admin")).toBe(true);
    expect(isAdminTabVisible(ADMIN_TABS[0], "admin")).toBe(true);
  });
});
