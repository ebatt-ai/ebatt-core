// @vitest-environment jsdom
/**
 * EBATT-BUGFIX-3405 — the Assistant signup gate returns the visitor to the
 * Assistant and says truthfully where the draft lives.
 *
 * The real <Modal> primitive portals into document.body, which jsdom supports;
 * `screen` reads the same document. next/link is replaced by a plain <a> so the
 * emitted href is in the DOM without a router context.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import SignupGateModal from "@/components/auth/SignupGateModal";

const ORIGIN = "https://example.invalid";

/** Parsed link URL — the query is read through searchParams, never the raw string. */
function linkUrl(link: HTMLElement): URL {
  const href = link.getAttribute("href");
  expect(href).not.toBeNull();
  return new URL(href as string, ORIGIN);
}

/** One link points at `pathname` with exactly one `returnTo` equal to `expected`, no `return`. */
function expectReturnTo(link: HTMLElement, pathname: string, expected: string): void {
  const url = linkUrl(link);
  expect(url.pathname).toBe(pathname);
  expect(url.searchParams.getAll("returnTo")).toEqual([expected]);
  expect(url.searchParams.has("return")).toBe(false);
}

afterEach(() => {
  cleanup();
});

describe("SignupGateModal — return path (EBATT-BUGFIX-3405)", () => {
  it("default returnPath: both links carry one returnTo=/ai-assistant and no return", () => {
    render(<SignupGateModal isOpen onClose={() => {}} />);

    expectReturnTo(
      screen.getByRole("link", { name: "Create free account" }),
      "/auth/signup",
      "/ai-assistant",
    );
    expectReturnTo(
      screen.getByRole("link", { name: "Log in" }),
      "/auth/login",
      "/ai-assistant",
    );
  });

  it("encodes a returnPath that carries its own query string", () => {
    const returnPath = "/tools/ieee-485-battery-sizing?tab=results";
    render(<SignupGateModal isOpen onClose={() => {}} returnPath={returnPath} />);

    expectReturnTo(
      screen.getByRole("link", { name: "Create free account" }),
      "/auth/signup",
      returnPath,
    );
    expectReturnTo(
      screen.getByRole("link", { name: "Log in" }),
      "/auth/login",
      returnPath,
    );
  });
});

describe("SignupGateModal — draft copy (EBATT-BUGFIX-3405)", () => {
  it("keeps the first sentence and says the draft stays in this browser tab", () => {
    render(<SignupGateModal isOpen onClose={() => {}} />);

    expect(
      screen.getByText(
        /Create a free account to keep your AI conversation and save deliverables to a project\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Your draft stays in this browser tab\. After you confirm your email, open the Assistant in this tab to carry on\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/current draft will be restored/i),
    ).not.toBeInTheDocument();
  });
});
