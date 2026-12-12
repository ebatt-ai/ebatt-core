// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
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
  default: () => React.createElement("div", { "data-testid": "account-menu-stub" }),
}));

import CosmicHeader from "@/components/layout/CosmicHeader";
import { TenantBrandProvider } from "@/components/layout/TenantBrandProvider";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";
import type { TenantBrand } from "@/lib/api/tenant";

const AUTH_USER = { id: "u1", email: "user@example.com", role: "user" };

// EBATT-899 (BS_S5): a waived branded site hides the Credits entry point.
const WAIVED_BRAND: TenantBrand = {
  tenantId: "ra-bs-ui",
  displayName: "RA BS UI",
  productName: "RA BS UI",
  logoUrl: null,
  primaryColorHex: null,
  settings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};

function renderWaived(ui: React.ReactElement): void {
  render(<TenantBrandProvider brand={WAIVED_BRAND}>{ui}</TenantBrandProvider>);
}

describe("CosmicHeader — mobile drawer", () => {
  beforeEach(() => {
    mockPathname = "/";
    mockAuth = { state: "ready", isAdmin: false, user: AUTH_USER };
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("hamburger button initial state: aria-expanded=false", () => {
    render(<CosmicHeader />);
    const hamburger = screen.getByRole("button", { name: /open menu/i });
    expect(hamburger).toHaveAttribute("aria-expanded", "false");
  });

  it("clicking hamburger opens drawer: aria-expanded=true and #mobile-menu present", async () => {
    render(<CosmicHeader />);
    const hamburger = screen.getByRole("button", { name: /open menu/i });
    fireEvent.click(hamburger);
    await waitFor(() => {
      expect(hamburger).toHaveAttribute("aria-expanded", "true");
    });
    expect(document.getElementById("mobile-menu")).toBeInTheDocument();
  });

  it("drawer renders 6 top-level nav items when authenticated", async () => {
    render(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    expect(drawer.textContent).toContain("Sizing");
    expect(drawer.textContent).toContain("Search");
    // EBATT-255 Sprint 1: "Layout" collapsed into a single "Design Studio" item.
    expect(drawer.textContent).toContain("Design Studio");
    expect(drawer.textContent).toContain("Quotes");
    expect(drawer.textContent).toContain("Library");
    expect(drawer.textContent).toContain("Assistant");
  });

  it("Sizing sub-items render inline in drawer (no interaction needed)", async () => {
    render(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    expect(drawer.textContent).toContain("IEEE 485 Sizing");
    expect(drawer.textContent).toContain("Hydrogen Venting");
    expect(drawer.textContent).toContain("Hybrid");
  });

  it("Design Studio renders as a single drawer link with no Layout sub-items (EBATT-255 Sprint 1)", async () => {
    render(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    // Single link to the consolidated studio route.
    expect(drawer.querySelector('a[href="/design-studio"]')).not.toBeNull();
    // The former Layout sub-menu (2D Floor Plan / 3D View / H2 Zones) is gone.
    expect(drawer.textContent).not.toContain("2D Floor Plan");
    expect(drawer.textContent).not.toContain("3D View");
    expect(drawer.textContent).not.toContain("H2 Zones");
  });

  it("tapping a drawer item closes the drawer", async () => {
    render(<CosmicHeader />);
    const hamburger = screen.getByRole("button", { name: /open menu/i });
    fireEvent.click(hamburger);
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    // Click the Assistant link inside the drawer (scoped by href to avoid desktop nav ambiguity)
    const drawer = document.getElementById("mobile-menu")!;
    const assistantLink = drawer.querySelector('a[href="/ai-assistant"]') as HTMLElement;
    expect(assistantLink).not.toBeNull();
    fireEvent.click(assistantLink);
    await waitFor(() => {
      expect(hamburger).toHaveAttribute("aria-expanded", "false");
    });
    expect(document.getElementById("mobile-menu")).not.toBeInTheDocument();
  });

  it("unauthenticated drawer: Sign in + Sign up + Sizing + Assistant; Search/Layout/Quotes/Library absent", async () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    expect(drawer.textContent).toContain("Sign in");
    expect(drawer.textContent).toContain("Sign up");
    expect(drawer.textContent).toContain("Sizing");
    expect(drawer.textContent).toContain("Assistant");
    expect(drawer.textContent).not.toContain("Search");
    expect(drawer.textContent).not.toContain("Quotes");
    expect(drawer.textContent).not.toContain("Library");
  });

  it("single-accent: no rainbow colour classes present in drawer", async () => {
    render(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    const allClasses = [...drawer.querySelectorAll("[class]")]
      .map((el) => el.className)
      .join(" ");
    expect(allClasses).not.toMatch(/text-(indigo|teal|amber|emerald|violet|orange|sky|cyan)-300/);
  });

  it("each drawer interactive element has min-h-[44px] for ≥ 44 px touch target", async () => {
    render(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    const interactiveItems = [...drawer.querySelectorAll("a[class], button[class]")] as HTMLElement[];
    expect(interactiveItems.length).toBeGreaterThan(0);
    for (const item of interactiveItems) {
      expect(item.className).toContain("min-h-[44px]");
    }
  });

  it("T2-1: a waived provider renders no Credits link and keeps the other signed-in items", async () => {
    renderWaived(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    expect(drawer.querySelector('a[href="/credits"]')).toBeNull();
    expect(drawer.textContent).not.toContain("Credits");
    // The rest of the signed-in drawer is untouched.
    expect(drawer.querySelector('a[href="/battery-search"]')).not.toBeNull();
    expect(drawer.querySelector('a[href="/design-studio"]')).not.toBeNull();
    expect(drawer.querySelector('a[href="/quotes"]')).not.toBeNull();
    expect(drawer.querySelector('a[href="/projects"]')).not.toBeNull();
    expect(drawer.textContent).toContain("Sign out");
  });

  it("T2-2: no provider keeps today's Credits link in the drawer", async () => {
    render(<CosmicHeader />);
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    await waitFor(() => expect(document.getElementById("mobile-menu")).toBeInTheDocument());
    const drawer = document.getElementById("mobile-menu")!;
    const credits = drawer.querySelector('a[href="/credits"]');
    expect(credits).not.toBeNull();
    expect(credits).toHaveTextContent("Credits");
  });
});
