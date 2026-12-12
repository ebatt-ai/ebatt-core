// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks ---
// Mirrors cosmic-header-nav-items.test.tsx, EXCEPT @/components/layout/AccountMenu
// is intentionally NOT mocked so the real dropdown can be exercised in case 6.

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

import CosmicHeader from "@/components/layout/CosmicHeader";
import AccountMenu from "@/components/layout/AccountMenu";

const SUPER_ADMIN = { id: "u0", email: "owner@ebatt.ai", role: "super_admin" };
const ADMIN_USER = { id: "u2", email: "admin@ebatt.ai", role: "admin" };
const EXPERT_USER = { id: "u3", email: "expert@ebatt.ai", role: "expert" };
const PLAIN_USER = { id: "u1", email: "user@example.com", role: "user" };

function openDrawer(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
  const drawer = document.getElementById("mobile-menu");
  expect(drawer).toBeInTheDocument();
  return drawer!;
}

function mainNav(): HTMLElement {
  return screen.getByRole("navigation", { name: "Main navigation" });
}

describe("CosmicHeader — role-gated nav (Battery Data + Expert Queue)", () => {
  beforeEach(() => {
    mockPathname = "/";
    mockAuth = { state: "ready", isAdmin: false, user: PLAIN_USER };
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("super_admin: mobile drawer contains Battery Data", () => {
    mockAuth = { state: "ready", isAdmin: true, user: SUPER_ADMIN };
    render(<CosmicHeader />);
    const drawer = openDrawer();
    expect(within(drawer).getByText("Battery Data")).toBeInTheDocument();
  });

  it("admin: Battery Data present in drawer; Expert Queue absent (desktop + drawer)", () => {
    mockAuth = { state: "ready", isAdmin: true, user: ADMIN_USER };
    render(<CosmicHeader />);
    // Expert Queue must not be in the desktop nav for admin (route denies admin).
    expect(within(mainNav()).queryByRole("link", { name: "Expert Queue" })).not.toBeInTheDocument();
    const drawer = openDrawer();
    expect(within(drawer).getByText("Battery Data")).toBeInTheDocument();
    expect(within(drawer).queryByText("Expert Queue")).not.toBeInTheDocument();
  });

  it("expert: Expert Queue present (href=/expert-queue); Battery Data absent", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: EXPERT_USER };
    render(<CosmicHeader />);
    const link = within(mainNav()).getByRole("link", { name: "Expert Queue" });
    expect(link).toHaveAttribute("href", "/expert-queue");
    // isAdmin is false → no mobile Battery Data; the (closed) account menu keeps
    // its Battery Data out of the DOM, so it appears nowhere for expert.
    const drawer = openDrawer();
    expect(within(drawer).queryByText("Battery Data")).not.toBeInTheDocument();
    expect(screen.queryByText("Battery Data")).not.toBeInTheDocument();
  });

  it("super_admin: Expert Queue present in desktop nav", () => {
    mockAuth = { state: "ready", isAdmin: true, user: SUPER_ADMIN };
    render(<CosmicHeader />);
    const link = within(mainNav()).getByRole("link", { name: "Expert Queue" });
    expect(link).toHaveAttribute("href", "/expert-queue");
  });

  it("user: neither Battery Data nor Expert Queue (desktop + drawer)", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: PLAIN_USER };
    render(<CosmicHeader />);
    expect(within(mainNav()).queryByRole("link", { name: "Expert Queue" })).not.toBeInTheDocument();
    const drawer = openDrawer();
    expect(within(drawer).queryByText("Battery Data")).not.toBeInTheDocument();
    expect(within(drawer).queryByText("Expert Queue")).not.toBeInTheDocument();
  });

  it("AccountMenu (super_admin): Battery Data menuitem rendered on open", async () => {
    render(<AccountMenu user={SUPER_ADMIN} />);
    fireEvent.click(screen.getByRole("button", { name: /account menu/i }));
    const item = await screen.findByRole("menuitem", { name: "Battery Data" });
    expect(item).toHaveAttribute("href", "/batteries");
  });

  it("AccountMenu (user): Battery Data absent even when opened", async () => {
    render(<AccountMenu user={PLAIN_USER} />);
    fireEvent.click(screen.getByRole("button", { name: /account menu/i }));
    // The dropdown opens (Credits + Sign out appear) but no Battery Data section.
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Credits" })).toBeInTheDocument());
    expect(screen.queryByRole("menuitem", { name: "Battery Data" })).not.toBeInTheDocument();
  });
});
