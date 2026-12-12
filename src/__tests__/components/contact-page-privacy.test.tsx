// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { ContactPageClient } from "@/components/contact/ContactPageClient";
import { ToastProvider } from "@/components/ui/ToastProvider";

afterEach(cleanup);

/**
 * EBATT-865: the contact form renders a Privacy Policy link immediately above the
 * Send Message button, so a person handing over personal data can read the policy.
 */
describe("ContactPageClient privacy link (EBATT-865)", () => {
  it("should render a Privacy Policy link before the Send Message button", () => {
    render(
      <ToastProvider>
        <ContactPageClient />
      </ToastProvider>,
    );

    const link = screen.getByRole("link", { name: "Privacy Policy" });
    expect(link).toHaveAttribute("href", "/privacy");

    const button = screen.getByRole("button", { name: /Send Message/ });
    expect(
      link.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
