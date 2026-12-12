// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 1, SPEC §5 cases 7-8: the floating feedback button is absent on the interview
 * pages, which is where an answer must not land (the panel files a GitHub issue carrying the
 * reporter's email, src/lib/feedback/github-client.ts:30).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const mocks = vi.hoisted(() => ({
  pathname: null as string | null,
  isOpen: false,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

vi.mock("@/components/feedback/FeedbackProvider", () => ({
  useFeedback: () => ({
    isOpen: mocks.isOpen,
    defaultType: "bug",
    defaultTitle: "",
    open: () => {},
    close: () => {},
  }),
}));

import FeedbackButton, { isFeedbackHiddenPath } from "@/components/feedback/FeedbackButton";

afterEach(() => {
  cleanup();
  mocks.pathname = null;
  mocks.isOpen = false;
});

describe("EBATT-716 Sprint 1 — feedback button on interview paths", () => {
  it("case 7: isFeedbackHiddenPath hides the interview paths only", () => {
    expect(isFeedbackHiddenPath("/interview")).toBe(true);
    expect(isFeedbackHiddenPath("/interview/x")).toBe(true);
    expect(isFeedbackHiddenPath("/admin-interviews")).toBe(true);
    expect(isFeedbackHiddenPath("/tools")).toBe(false);
    expect(isFeedbackHiddenPath("/interviews-x")).toBe(false);
    expect(isFeedbackHiddenPath("/")).toBe(false);
    expect(isFeedbackHiddenPath(null)).toBe(false);
  });

  it("case 8: the button renders off the interview paths and never on them", () => {
    mocks.pathname = "/interview";
    const hidden = render(<FeedbackButton />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(hidden.container).toBeEmptyDOMElement();

    mocks.pathname = "/tools";
    render(<FeedbackButton />);
    expect(screen.getByRole("button", { name: /report a bug/i })).toBeInTheDocument();

    cleanup();
    mocks.pathname = "/tools";
    mocks.isOpen = true;
    render(<FeedbackButton />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
