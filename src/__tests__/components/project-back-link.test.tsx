// @vitest-environment jsdom
/**
 * Unit tests for ProjectBackLink (BUG-FIX-141).
 * Verifies referrer-aware default and AI Assistant fallback.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import ProjectBackLink from "@/components/projects/ProjectBackLink";

describe("ProjectBackLink", () => {
  afterEach(() => {
    cleanup();
    Object.defineProperty(document, "referrer", {
      value: "",
      configurable: true,
    });
  });

  it("defaults to '← Back to projects' linking to /projects when referrer is empty", () => {
    Object.defineProperty(document, "referrer", {
      value: "",
      configurable: true,
    });
    render(<ProjectBackLink projectId="proj-42" />);
    const link = screen.getByRole("link", { name: /Back to projects/i });
    expect(link).toHaveAttribute("href", "/projects");
  });

  it("swaps to '← Back to AI Assistant' when document.referrer points at /ai-assistant", async () => {
    Object.defineProperty(document, "referrer", {
      value: "https://ebatt.ai/ai-assistant",
      configurable: true,
    });
    render(<ProjectBackLink projectId="proj-42" />);
    const link = await screen.findByRole("link", {
      name: /Back to AI Assistant/i,
    });
    await waitFor(() => {
      expect(link).toHaveAttribute(
        "href",
        "/ai-assistant?projectId=proj-42",
      );
    });
  });
});
