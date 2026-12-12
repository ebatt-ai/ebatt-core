// @vitest-environment jsdom
/**
 * EBATT-216 post-deploy fix #46 — Header "AI Assistant" nav link visibility.
 *
 * Sprint 5 opened /ai-assistant to all users but the nav link wrapper stayed
 * admin-only. This test pins the three-state behaviour:
 *   - anon   → "AI Assistant" visible, "Battery Data" hidden
 *   - authed → "AI Assistant" visible, "Battery Data" hidden
 *   - admin  → both visible
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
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
  return { Menu: stub("Menu"), X: stub("X") };
});

vi.mock("@/components/shared/OfflineIndicator", () => ({
  default: () =>
    React.createElement("div", { "data-testid": "offline-indicator" }),
}));

import Header from "@/components/layout/LegacyHeader";

describe("Header — AI Assistant nav link visibility (#46)", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("anon: renders AI Assistant link, does NOT render Battery Data", () => {
    mockAuth = { state: "unauthenticated", isAdmin: false, user: null };
    render(<Header />);

    const aiLinks = screen.getAllByRole("link", { name: /^AI Assistant$/i });
    expect(aiLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of aiLinks) {
      expect(link).toHaveAttribute("href", "/ai-assistant");
    }
    expect(
      screen.queryByRole("link", { name: /^Battery Data$/i }),
    ).not.toBeInTheDocument();
  });

  it("authenticated non-admin (forbidden): renders AI Assistant, hides Battery Data", () => {
    mockAuth = { state: "forbidden", isAdmin: false, user: null };
    render(<Header />);

    const aiLinks = screen.getAllByRole("link", { name: /^AI Assistant$/i });
    expect(aiLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of aiLinks) {
      expect(link).toHaveAttribute("href", "/ai-assistant");
    }
    expect(
      screen.queryByRole("link", { name: /^Battery Data$/i }),
    ).not.toBeInTheDocument();
  });

  it("admin (ready + isAdmin): renders both AI Assistant and Battery Data", () => {
    mockAuth = {
      state: "ready",
      isAdmin: true,
      user: { id: "u1", email: "a@b.c", role: "admin" },
    };
    render(<Header />);

    const aiLinks = screen.getAllByRole("link", { name: /^AI Assistant$/i });
    expect(aiLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of aiLinks) {
      expect(link).toHaveAttribute("href", "/ai-assistant");
    }

    const batteryLinks = screen.getAllByRole("link", {
      name: /^Battery Data$/i,
    });
    expect(batteryLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of batteryLinks) {
      expect(link).toHaveAttribute("href", "/batteries");
    }
  });
});
