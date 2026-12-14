// @vitest-environment jsdom
/**
 * EBATT-472 Sprint 1 — characterization test for the /admin-13 shell.
 *
 * Written and greened against the UNMODIFIED AdminDashboardClient.tsx BEFORE
 * the tab set was extracted into ./admin-tabs. It pins the shell's observable
 * behaviour — tab-bar order/labels/active styling, the two refusal states, the
 * super-admin-only Atlas link, and the shared error banner's persistence across
 * a tab switch — so the extraction is provably behaviour-preserving.
 *
 * If this file needs edits to pass after a refactor, the refactor changed
 * behaviour: revert it rather than adjusting the assertions (spec §5).
 *
 * The seven zero-prop tab bodies are stubbed: the subject here is the shell,
 * not the panels (each has its own tests), and stubbing keeps case 4
 * deterministic — the real CabinetCatalogTab fetches on mount.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("@/components/admin/ManufacturerManagement", () => ({
  default: () => <div data-testid="tab-manufacturers" />,
}));
vi.mock("@/components/admin/QuoteMonitoring", () => ({
  default: () => <div data-testid="tab-quotes" />,
}));
vi.mock("@/components/admin/DatasheetImport", () => ({
  default: () => <div data-testid="tab-datasheets" />,
}));
vi.mock("@/components/admin/ReviewQueue", () => ({
  default: () => <div data-testid="tab-review" />,
}));
vi.mock("@/components/admin/VendorListingsTab", () => ({
  default: () => <div data-testid="tab-vendor-listings" />,
}));
vi.mock("@/components/admin/ExpertRequestsAdmin", () => ({
  default: () => <div data-testid="tab-expert-requests" />,
}));
// EBATT-882 Sprint 4 — the reviewed-design tab. The real panel fetches on mount and this
// file's fetch stub throws on unstubbed URLs, so the stub is load-bearing.
vi.mock("@/components/admin/DesignReviewOrdersAdmin", () => ({
  default: () => <div data-testid="tab-design-reviews" />,
}));
// EBATT-883 Sprint 5 — the usage tab. The real panel fetches on mount.
vi.mock("@/components/admin/UsageCountsAdmin", () => ({
  default: () => <div data-testid="tab-usage" />,
}));
// EBATT-884 Sprint 5 — the statements panel. Hidden by default; stubbed so a probe-200 test
// never hits the real panel's fetch.
vi.mock("@/components/admin/StatementsAdmin", () => ({
  default: () => <div data-testid="tab-statements" />,
}));
vi.mock("@/components/admin/CabinetCatalogTab", () => ({
  default: () => <div data-testid="tab-cabinets" />,
}));
// EBATT-580 Sprint 1 — the tenth tab, stubbed like its siblings: the real panel
// fetches /api/v1/components on mount and this file's fetch stub throws on
// unstubbed URLs.
vi.mock("@/components/admin/ComponentCatalogTab", () => ({
  default: () => <div data-testid="tab-components" />,
}));
// EBATT-480 Sprint 6 — the ninth tab. Stubbed like its siblings: the real panel
// fetches the list and aggregate routes on mount, which would race this file's
// users-endpoint fetch stub.
vi.mock("@/components/admin/AiFeedbackTab", () => ({
  default: () => <div data-testid="tab-ai-feedback" />,
}));
vi.mock("@/components/admin/AccountDeletionAdmin", () => ({
  default: () => <div data-testid="tab-account-deletion" />,
}));
// EBATT-951 Sprint 6 — the fifteenth tab. The real panel fetches on mount and this
// file's fetch stub throws on unstubbed URLs, so the stub is load-bearing.
vi.mock("@/components/admin/PublicIssuesTab", () => ({
  default: () => <div data-testid="tab-public-issues" />,
}));
// EBATT-967 Sprint 4 — the testimonials panel. Hidden by default; stubbed so a probe-200 test
// never hits the real panel's fetch (which this file's stub would reject).
vi.mock("@/components/admin/TestimonialsAdmin", () => ({
  default: () => <div data-testid="tab-testimonials" />,
}));

import AdminDashboardClient from "@/app/admin-13/AdminDashboardClient";

/** Declaration order of the shipped tab bar — the thing being pinned. */
const EXPECTED_TAB_LABELS = [
  "Users",
  "Manufacturers",
  "Quotes",
  "Datasheets",
  "Review Queue",
  "Vendor Listings",
  "Expert Requests",
  "Orders",
  "Usage",
  "Cabinets",
  "Components",
  "AI Feedback",
  "Delete account",
  "Public issues",
];

interface StubOptions {
  role?: string;
  authOk?: boolean;
  usersOk?: boolean;
  statementsProbeOk?: boolean;
  testimonialsProbeOk?: boolean;
}

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

function stubFetch({
  role = "admin",
  authOk = true,
  usersOk = true,
  statementsProbeOk = false,
  testimonialsProbeOk = false,
}: StubOptions = {}): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.startsWith("/api/auth/check")) {
        return authOk
          ? jsonResponse(true, 200, {
              authenticated: true,
              user: { id: "user-1", email: "admin@ebatt.ai", role },
            })
          : jsonResponse(false, 401, {});
      }
      if (url.startsWith("/api/v1/admin/statements")) {
        return statementsProbeOk
          ? jsonResponse(true, 200, { success: true, result: { enabled: true } })
          : jsonResponse(false, 404, { success: false, error: { message: "Not found" } });
      }
      if (url.startsWith("/api/v1/admin/testimonials")) {
        return testimonialsProbeOk
          ? jsonResponse(true, 200, { success: true, result: { enabled: true } })
          : jsonResponse(false, 404, { success: false, error: { message: "Not found" } });
      }
      if (url.startsWith("/api/v1/admin/users")) {
        return usersOk
          ? jsonResponse(true, 200, {
              result: { users: [], pagination: null },
            })
          : jsonResponse(false, 500, {
              error: { message: "Users fetch failed" },
            });
      }
      throw new Error(`Unstubbed fetch in characterization test: ${url}`);
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AdminDashboardClient shell (characterization)", () => {
  it("renders exactly the fourteen tabs in declaration order with Users active", async () => {
    stubFetch({ role: "admin" });
    render(<AdminDashboardClient />);
    await screen.findByText("No users found");

    const buttons = screen.getAllByRole("button");
    // Positional comparison, not fourteen independent lookups: order is the
    // invariant the registry extraction could silently break.
    expect(buttons.map((b) => b.textContent)).toEqual(EXPECTED_TAB_LABELS);
    expect(buttons[0]).toHaveClass("border-cyan-500");
    expect(buttons[0]).toHaveClass("text-cyan-300");
  });

  it("wraps the sixteen-tab bar (`flex-wrap`) instead of widening the page, keeping every tab ≥44 px", async () => {
    // EBATT-BUGFIX-3454 — at 1280 px the single-line tab bar widened the page.
    // The bar now wraps; jsdom cannot measure layout, so this pins the class
    // contract only. The pixels are checked in the operator browser check.
    stubFetch({ role: "admin", statementsProbeOk: true, testimonialsProbeOk: true });
    render(<AdminDashboardClient />);
    await screen.findByRole("button", { name: "Statements" });
    await screen.findByRole("button", { name: "Testimonials" });

    // The tab buttons are direct children of the tab-bar <div>.
    const bar = screen.getByRole("button", { name: "Users" }).parentElement;
    expect(bar).not.toBeNull();
    expect(bar).toHaveClass("flex", "flex-wrap", "border-b", "border-slate-700");
    expect(bar).not.toHaveClass("overflow-x-auto");

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(16);
    for (const btn of buttons) {
      expect(bar).toContainElement(btn);
      expect(btn).toHaveClass("min-h-[44px]");
    }
  });

  it("shows the Statements tab only when the probe answers 200", async () => {
    stubFetch({ role: "admin", statementsProbeOk: true });
    render(<AdminDashboardClient />);
    expect(await screen.findByRole("button", { name: "Statements" })).toBeInTheDocument();
  });

  it("shows the Testimonials tab only when its probe answers 200, leaving the default labels intact (case 54)", async () => {
    stubFetch({ role: "admin", testimonialsProbeOk: true });
    render(<AdminDashboardClient />);
    expect(await screen.findByRole("button", { name: "Testimonials" })).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      ...EXPECTED_TAB_LABELS,
      "Testimonials",
    ]);

    cleanup();
    vi.unstubAllGlobals();

    stubFetch({ role: "admin" });
    render(<AdminDashboardClient />);
    await screen.findByText("No users found");
    expect(screen.queryByRole("button", { name: "Testimonials" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(EXPECTED_TAB_LABELS);
  });

  it("shows the Atlas Review link for super_admin and hides it for admin", async () => {
    stubFetch({ role: "super_admin" });
    render(<AdminDashboardClient />);
    await screen.findByText("No users found");

    const link = screen.getByRole("link", { name: /Atlas Review/ });
    expect(link).toHaveAttribute("href", "/admin-atlas-7");
    expect(
      screen.getAllByRole("button").map((b) => b.textContent),
    ).toEqual(EXPECTED_TAB_LABELS);

    cleanup();
    vi.unstubAllGlobals();

    stubFetch({ role: "admin" });
    render(<AdminDashboardClient />);
    await screen.findByText("No users found");
    expect(
      screen.queryByRole("link", { name: /Atlas Review/ }),
    ).not.toBeInTheDocument();
  });

  it("refuses non-admin roles and unauthenticated sessions without a tab bar", async () => {
    stubFetch({ role: "user" });
    render(<AdminDashboardClient />);
    await screen.findByText("Access Denied");
    expect(screen.queryAllByRole("button")).toHaveLength(0);

    cleanup();
    vi.unstubAllGlobals();

    stubFetch({ authOk: false });
    render(<AdminDashboardClient />);
    await screen.findByText("Authentication Required");
    expect(screen.getByRole("link", { name: "Log In" })).toHaveAttribute(
      "href",
      "/auth/login",
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("keeps the shared error banner mounted after switching away from Users", async () => {
    stubFetch({ role: "admin", usersOk: false });
    render(<AdminDashboardClient />);

    expect(await screen.findByText("Users fetch failed")).toBeInTheDocument();
    expect(screen.getByText("No users found")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cabinets" }));

    // The banner lives above the tab content and outside every conditional, so
    // it survives the switch. This is shipped behaviour, deliberately pinned.
    expect(screen.getByText("Users fetch failed")).toBeInTheDocument();
    expect(screen.getByTestId("tab-cabinets")).toBeInTheDocument();
    expect(screen.queryByText("No users found")).not.toBeInTheDocument();
  });
});
