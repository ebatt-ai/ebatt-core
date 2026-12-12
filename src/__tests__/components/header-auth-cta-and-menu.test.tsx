// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

type MockAuthShape = {
  state: "loading" | "unauthenticated" | "forbidden" | "ready";
  isAdmin: boolean;
  user: { id: string; email: string; role: string } | null;
};

let mockAuth: MockAuthShape = {
  state: "loading",
  isAdmin: false,
  user: null,
};

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => mockAuth,
}));

vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    Menu: stub("Menu"),
    X: stub("X"),
    ChevronDown: stub("ChevronDown"),
  };
});

vi.mock("@/components/shared/OfflineIndicator", () => ({
  default: () =>
    React.createElement("div", { "data-testid": "offline-indicator" }),
}));

vi.mock("@/components/layout/ProjectNavChip", () => ({
  default: () =>
    React.createElement("div", { "data-testid": "project-nav-chip" }),
}));

import Header from "@/components/layout/LegacyHeader";

const ADMIN_USER = { id: "u1", email: "alice.cooper@ebatt.ai", role: "admin" };
const NONADMIN_USER = { id: "u2", email: "bob@example.com", role: "user" };

describe("Header — auth CTAs and account menu (#37 attempt #2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("unauthenticated: renders at least one Sign in link to /auth/login", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<Header />);
    const links = screen.getAllByRole("link", { name: /sign ?in/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/auth/login");
    }
  });

  it("loading: does NOT render any Sign in link (no flicker)", () => {
    mockAuth = { state: "loading", isAdmin: false, user: null };
    render(<Header />);
    expect(screen.queryByRole("link", { name: /sign ?in/i })).not.toBeInTheDocument();
  });

  it("ready (admin): does NOT render any Sign in link", () => {
    mockAuth = { state: "ready", isAdmin: true, user: ADMIN_USER };
    render(<Header />);
    expect(screen.queryByRole("link", { name: /sign ?in/i })).not.toBeInTheDocument();
  });

  it("forbidden (authed non-admin): does NOT render any Sign in link", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: NONADMIN_USER };
    render(<Header />);
    expect(screen.queryByRole("link", { name: /sign ?in/i })).not.toBeInTheDocument();
  });

  it("ready (admin) with user: renders an account menu trigger and dropdown is closed by default", () => {
    mockAuth = { state: "ready", isAdmin: true, user: ADMIN_USER };
    render(<Header />);
    const trigger = screen.getByRole("button", { name: /account menu for alice\.cooper@ebatt\.ai/i });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    // Initials derived from email local-part
    expect(trigger.textContent).toMatch(/AC/);
  });

  it("forbidden (authed non-admin) with user: renders an account menu trigger (non-admin authed users get the dropdown)", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: NONADMIN_USER };
    render(<Header />);
    const trigger = screen.getByRole("button", { name: /account menu for bob@example\.com/i });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
  });

  it("unauthenticated: does NOT render an account menu trigger", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<Header />);
    expect(
      screen.queryByRole("button", { name: /account menu/i }),
    ).not.toBeInTheDocument();
  });

  it("ready: clicking the trigger opens the menu and reveals a Sign out button + Credits link", () => {
    mockAuth = { state: "ready", isAdmin: true, user: ADMIN_USER };
    render(<Header />);
    const trigger = screen.getByRole("button", { name: /account menu/i });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu");
    expect(menu).toBeInTheDocument();
    const signOut = screen.getByRole("menuitem", { name: /sign out/i });
    expect(signOut).toBeInTheDocument();
    const credits = screen.getByRole("menuitem", { name: /credits/i });
    expect(credits).toHaveAttribute("href", "/credits");
    // Email visible inside the menu
    expect(menu.textContent).toContain("alice.cooper@ebatt.ai");
  });

  it("ready: clicking Sign out POSTs to /api/auth/logout with credentials: include", async () => {
    mockAuth = { state: "ready", isAdmin: true, user: ADMIN_USER };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    vi.spyOn(globalThis, "fetch").mockImplementation(fetchMock as unknown as typeof fetch);
    // Prevent jsdom from throwing on location.assign
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, assign: assignMock, href: "http://localhost/" },
    });

    render(<Header />);
    fireEvent.click(screen.getByRole("button", { name: /account menu/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /sign out/i }));

    // EBATT-669 Sprint 6: the open menu also mounts OrgSwitcher, which reads GET /api/v1/orgs.
    // Select the logout call rather than assuming it is the first (or the only) one.
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => url === "/api/auth/logout")).toBe(true),
    );
    const logoutCalls = fetchMock.mock.calls.filter(([url]) => url === "/api/auth/logout");
    expect(logoutCalls).toHaveLength(1);
    const call = logoutCalls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("/api/auth/logout");
    expect(call[1].method).toBe("POST");
    expect(call[1].credentials).toBe("include");
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith("/"));
  });
});
