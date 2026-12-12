// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks ---

// Mutable mock for useAdminAuth — per test case we flip the returned shape.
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

// Stub lucide-react icons used by Header.
vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    Menu: stub("Menu"),
    X: stub("X"),
  };
});

// Stub OfflineIndicator — it triggers network/event listeners we don't need here.
vi.mock("@/components/shared/OfflineIndicator", () => ({
  default: () => React.createElement("div", { "data-testid": "offline-indicator" }),
}));

import Header from "@/components/layout/LegacyHeader";

describe("Header — hybrid-calculator nav link visibility (EBATT-209-Sprint2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("authenticated non-admin (state=forbidden): renders Hybrid link pointing to /hybrid-calculator", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: null };
    render(<Header />);

    const links = screen.getAllByRole("link", { name: /^Hybrid$/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/hybrid-calculator");
    }
  });

  it("unauthenticated (state=unauthenticated): does NOT render Hybrid link", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<Header />);

    expect(screen.queryByRole("link", { name: /^Hybrid$/i })).not.toBeInTheDocument();
  });

  it("admin (state=ready + isAdmin): renders Hybrid link (admin is a superset of authenticated)", () => {
    mockAuth = {
      state: "ready",
      isAdmin: true,
      user: { id: "u1", email: "a@b.c", role: "admin" },
    };
    render(<Header />);

    const links = screen.getAllByRole("link", { name: /^Hybrid$/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/hybrid-calculator");
    }
  });
});
