// @vitest-environment jsdom
/**
 * EBATT-873 Sprint 2 — the RFQ form's contact-detail warning.
 *
 * A warning, never a block: an email in the title or a phone in the requirements renders one
 * inline warning naming the detected kind and the uploaded-file gap, and the submit button stays
 * enabled. A clean title renders none, and clearing the title removes it.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({ state: "authenticated", user: null, isAuthenticated: true }),
}));

import NewQuoteClient from "@/components/quotes/NewQuoteClient";

const TITLE_PLACEHOLDER = "e.g., 48V VRLA Battery Pack for Substation";
const REQUIREMENTS_PLACEHOLDER =
  "Describe any specific requirements: compliance standards, operating environment, certifications needed...";

function titleInput(): HTMLInputElement {
  return screen.getByPlaceholderText(TITLE_PLACEHOLDER) as HTMLInputElement;
}

function requirementsInput(): HTMLTextAreaElement {
  return screen.getByPlaceholderText(REQUIREMENTS_PLACEHOLDER) as HTMLTextAreaElement;
}

describe("NewQuoteClient contact-detail warning", () => {
  beforeEach(() => {
    cleanup();
  });

  afterEach(() => {
    cleanup();
  });

  it("warns on an email in the title, says files are not checked, and keeps submit enabled", () => {
    render(<NewQuoteClient />);

    fireEvent.change(titleInput(), { target: { value: "Email ada@example.com for the spec" } });

    const warning = screen.getByTestId("contact-detail-warning");
    expect(warning).toBeInTheDocument();
    expect(warning).toHaveTextContent("an email address");
    expect(warning).toHaveTextContent("We do not check uploaded files");
    expect(screen.getByRole("button", { name: "Create Quote Request" })).toBeEnabled();
  });

  it("removes the warning when the title is cleared", () => {
    render(<NewQuoteClient />);

    fireEvent.change(titleInput(), { target: { value: "Email ada@example.com for the spec" } });
    expect(screen.getByTestId("contact-detail-warning")).toBeInTheDocument();

    fireEvent.change(titleInput(), { target: { value: "" } });
    expect(screen.queryByTestId("contact-detail-warning")).not.toBeInTheDocument();
  });

  it("renders no warning for a clean title", () => {
    render(<NewQuoteClient />);

    fireEvent.change(titleInput(), { target: { value: "48V VRLA Battery Pack for Substation" } });
    expect(screen.queryByTestId("contact-detail-warning")).not.toBeInTheDocument();
  });

  it("warns with the phone variant for a phone number in the requirements", () => {
    render(<NewQuoteClient />);

    fireEvent.change(requirementsInput(), { target: { value: "call 021 123 4567" } });

    const warning = screen.getByTestId("contact-detail-warning");
    expect(warning).toHaveTextContent("a phone number");
    expect(screen.getByRole("button", { name: "Create Quote Request" })).toBeEnabled();
  });
});
