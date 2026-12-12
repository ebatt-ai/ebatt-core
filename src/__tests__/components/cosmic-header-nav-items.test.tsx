// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks ---

let mockPathname = "/";

type MockAuthShape = {
  state: "loading" | "unauthenticated" | "forbidden" | "ready";
  isAdmin: boolean;
  user: { id: string; email: string; role: string } | null;
};

let mockAuth: MockAuthShape = {
  state: "ready",
  isAdmin: false,
  user: { id: "u1", email: "user@example.com", role: "user" },
};

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => mockAuth,
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    status: "idle",
    error: null,
    activate: vi.fn(),
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(async () => []),
  }),
}));

vi.mock("lucide-react", () => ({
  Menu: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "icon-menu", ...props }),
}));

vi.mock("@/components/shared/OfflineIndicator", () => ({
  default: () => React.createElement("div", { "data-testid": "offline-indicator" }),
}));

vi.mock("@/components/layout/ProjectNavChip", () => ({
  default: () => React.createElement("div", { "data-testid": "project-nav-chip-stub" }),
}));

vi.mock("@/components/layout/AccountMenu", () => ({
  default: ({ user }: { user: { email: string } }) =>
    React.createElement("div", { "data-testid": "account-menu-stub", "data-email": user.email }),
}));

import CosmicHeader from "@/components/layout/CosmicHeader";

const AUTH_USER = { id: "u1", email: "user@example.com", role: "user" };
const ADMIN_USER = { id: "u2", email: "admin@ebatt.ai", role: "admin" };

const SUPER_ADMIN_USER = { id: "u3", email: "owner@ebatt.ai", role: "super_admin" };

/**
 * Decision 20 (eboss-site-2026-10): the header gains no nav link without an owner decision. Every link
 * inside <nav aria-label="Main navigation"> (CosmicHeader.tsx:125-204), by name, sorted. super_admin
 * renders all of them, including the role-gated Expert Queue (:185-193).
 */
const AUTHENTICATED_NAV_LINKS = [
  "Assistant",
  "DC System Configurator",
  "Design Studio",
  "Expert Queue",
  "Hybrid",
  "Hydrogen Venting",
  "IEEE 485 Sizing",
  "Library",
  "Quotes",
  "Search",
  "Sizing",
];
/** AUTHENTICATED_NAV_LINKS minus the five inside {isAuthenticated && (…)} (:149-195). "loading" renders this set too. */
const UNAUTHENTICATED_NAV_LINKS = ["Assistant", "DC System Configurator", "Hybrid", "Hydrogen Venting", "IEEE 485 Sizing", "Sizing"];

/**
 * Decision 20, mobile half (#1452): every link inside <nav aria-label="Mobile navigation"> (the
 * {isMobileMenuOpen && …} drawer in CosmicHeader.tsx), by name, sorted. super_admin renders all of
 * them. Read from the drawer markup, not from a test run. Sign out is a <button>, so it is not a link.
 */
const AUTHENTICATED_MOBILE_NAV_LINKS = [
  "Assistant", // Assistant (always)
  "Battery Data", // footer: {isAuthenticated && isAdmin && …}
  "Credits", // footer: {isAuthenticated && …}
  "DC System Configurator", // Sizing group
  "Design Studio", // authenticated group {isAuthenticated && (…)}
  "Expert Queue", // expert-queue gate {canSeeExpertQueue && …}
  "Hybrid", // Sizing group
  "Hydrogen Venting", // Sizing group
  "IEEE 485 Sizing", // Sizing group
  "Launch Tools", // footer CTA (always)
  "Library", // authenticated group
  "Quotes", // authenticated group
  "Search", // authenticated group
  "Sizing", // Sizing group
];
/**
 * Unauthenticated drawer: the Sizing group, Assistant, the footer's Launch Tools, and the footer's
 * {adminAuthState === "unauthenticated" && …} Sign in / Sign up, which render inside the landmark.
 * "loading" renders neither Sign in nor Sign up, so it is NOT this set.
 */
const UNAUTHENTICATED_MOBILE_NAV_LINKS = [
  "Assistant", // Assistant (always)
  "DC System Configurator", // Sizing group
  "Hybrid", // Sizing group
  "Hydrogen Venting", // Sizing group
  "IEEE 485 Sizing", // Sizing group
  "Launch Tools", // footer CTA (always)
  "Sign in", // footer: unauthenticated only
  "Sign up", // footer: unauthenticated only
  "Sizing", // Sizing group
];

/**
 * The desktop nav's link names, sorted, with the Sizing dropdown opened first: DropdownMenu renders
 * nothing while closed (CosmicHeader.tsx:43). No nav link has aria-label or aria-labelledby, so each
 * link's text is its accessible name; an icon-only link added later would read "" and still fail.
 */
function navLinkNames(): string[] {
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  fireEvent.mouseEnter(within(nav).getByRole("link", { name: "Sizing" }).closest("div.relative")!);
  return within(nav).getAllByRole("link").map((link) => link.textContent ?? "").sort();
}

/**
 * The mobile drawer's link names, sorted, after opening it through its real toggle (the drawer is
 * not mounted while closed). Same accessible-name reasoning as navLinkNames().
 */
function mobileNavLinkNames(): string[] {
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const nav = screen.getByRole("navigation", { name: "Mobile navigation" });
  return within(nav).getAllByRole("link").map((link) => link.textContent ?? "").sort();
}

describe("CosmicHeader — desktop nav items", () => {
  beforeEach(() => {
    mockPathname = "/";
    mockAuth = { state: "ready", isAdmin: false, user: AUTH_USER };
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("authenticated (super_admin): the six named items, and exactly the committed nav links (decision 20)", () => {
    // Set here, not inherited from beforeEach: super_admin is the one real useAdminAuth result that
    // renders every nav link ("ready" comes only with admin/super_admin, useAdminAuth.ts:48-52).
    mockAuth = { state: "ready", isAdmin: true, user: SUPER_ADMIN_USER };
    render(<CosmicHeader />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Sizing" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Search" })).toBeInTheDocument();
    // EBATT-255 Sprint 1: "Layout" dropdown collapsed into a single "Design Studio" link.
    expect(within(nav).getByRole("link", { name: "Design Studio" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Quotes" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Assistant" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Library" })).toBeInTheDocument();
    expect(navLinkNames()).toEqual(AUTHENTICATED_NAV_LINKS);
  });

  it("unauthenticated: only Sizing, its dropdown and Assistant in desktop nav (decision 20)", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<CosmicHeader />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Sizing" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Assistant" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Search" })).not.toBeInTheDocument();
    // EBATT-255 Sprint 1: the auth-gated layout item is now "Design Studio".
    expect(within(nav).queryByRole("link", { name: "Design Studio" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Quotes" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Library" })).not.toBeInTheDocument();
    expect(navLinkNames()).toEqual(UNAUTHENTICATED_NAV_LINKS);
  });

  it("active route: Library link has text-rim class and aria-current=page when pathname is /projects", () => {
    mockPathname = "/projects";
    render(<CosmicHeader />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const libraryLink = within(nav).getByRole("link", { name: "Library" });
    expect(libraryLink).toHaveAttribute("aria-current", "page");
    expect(libraryLink.className).toContain("text-rim");
    expect(libraryLink.className).toContain("border-rim");
  });

  it("Sizing dropdown: mouseEnter on wrapper reveals 3 calculator links", () => {
    render(<CosmicHeader />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const sizingLink = within(nav).getByRole("link", { name: "Sizing" });
    const sizingWrapper = sizingLink.closest("div.relative")!;
    expect(sizingWrapper).not.toBeNull();
    fireEvent.mouseEnter(sizingWrapper);
    expect(screen.getByRole("link", { name: "IEEE 485 Sizing" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Hydrogen Venting" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Hybrid" })).toBeInTheDocument();
  });

  it("Design Studio is a single link to /design-studio with no dropdown (EBATT-255 Sprint 1)", () => {
    render(<CosmicHeader />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const studioLink = within(nav).getByRole("link", { name: "Design Studio" });
    expect(studioLink).toHaveAttribute("href", "/design-studio");
    // Unlike Sizing, Design Studio is a plain link — not wrapped in a hover-dropdown.
    expect(studioLink.closest("div.relative")).toBeNull();
    // The former 3-item Layout dropdown no longer exists.
    expect(screen.queryByRole("link", { name: "2D Floor Plan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "3D View" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "H2 Zones" })).not.toBeInTheDocument();
  });

  it("Battery Data link is NOT in the main nav for any user (admin or not)", () => {
    mockAuth = { state: "ready", isAdmin: true, user: ADMIN_USER };
    render(<CosmicHeader />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).queryByText("Battery Data")).not.toBeInTheDocument();
  });
});

describe("CosmicHeader — mobile drawer nav items", () => {
  beforeEach(() => {
    mockPathname = "/";
    mockAuth = { state: "ready", isAdmin: false, user: AUTH_USER };
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("authenticated (super_admin): exactly the committed drawer links (decision 20)", () => {
    // super_admin with isAdmin opens every drawer gate: isAuthenticated, canSeeExpertQueue, isAdmin.
    mockAuth = { state: "ready", isAdmin: true, user: SUPER_ADMIN_USER };
    render(<CosmicHeader />);
    expect(mobileNavLinkNames()).toEqual(AUTHENTICATED_MOBILE_NAV_LINKS);
  });

  it("unauthenticated: exactly the committed drawer links, Sign in/Sign up included (decision 20)", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<CosmicHeader />);
    expect(mobileNavLinkNames()).toEqual(UNAUTHENTICATED_MOBILE_NAV_LINKS);
  });
});
