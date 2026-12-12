// @vitest-environment jsdom
/**
 * EBATT-255 Sprint 2 — DeprecationBanner.
 * Case 4: dismiss click writes the storageKey to sessionStorage and hides the
 * banner; a fresh mount with the key already present renders nothing.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import DeprecationBanner from "../DeprecationBanner";

// next/link → a plain anchor so we don't need the Next runtime.
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));

const STORAGE_KEY = "ebatt:deprecation-banner:room-layout";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("DeprecationBanner (EBATT-255 Sprint 2)", () => {
  it("renders the notice with a CTA to the target href", () => {
    render(
      <DeprecationBanner
        targetHref="/design-studio?view=plan"
        storageKey={STORAGE_KEY}
      />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /open design studio/i }),
    ).toHaveAttribute("href", "/design-studio?view=plan");
  });

  it("case 4: dismiss persists in sessionStorage and hides the banner", () => {
    render(
      <DeprecationBanner
        targetHref="/design-studio?view=plan"
        storageKey={STORAGE_KEY}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /dismiss deprecation notice/i }),
    );

    expect(sessionStorage.getItem(STORAGE_KEY)).toBe("1");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("re-mount with the key already set renders nothing", () => {
    sessionStorage.setItem(STORAGE_KEY, "1");
    render(
      <DeprecationBanner
        targetHref="/design-studio?view=plan"
        storageKey={STORAGE_KEY}
      />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
