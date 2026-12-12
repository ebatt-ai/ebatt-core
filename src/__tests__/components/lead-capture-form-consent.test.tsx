// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { LeadCaptureForm } from "@/components/tools/LeadCaptureForm";

/**
 * EBATT-BUGFIX-240: the PDF lead-capture form asks only for consent to receive the
 * requested report. No marketing wording. EBATT-865: the /privacy link now ships
 * beside the consent sentence, so it is asserted present rather than absent.
 */
const REPORT_CONSENT = "I consent to eBatt.ai storing my contact information to receive this report.";

function renderForm(): ReturnType<typeof render> {
  return render(
    <LeadCaptureForm isOpen onClose={vi.fn()} onSuccess={vi.fn()} calculatorType="ieee-485" />,
  );
}

async function fillContactFields(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  // EBATT-BUGFIX-2415: LeadCaptureForm moves focus to the email input 100 ms after mount
  // (LeadCaptureForm.tsx:76). Typing before that timer fires races it — the remaining
  // keystrokes land in whichever field the timer focused. Wait for the focus first.
  await waitFor(() => expect(screen.getByPlaceholderText("you@company.com")).toHaveFocus());
  await user.type(screen.getByPlaceholderText("you@company.com"), "ada@example.com");
  await user.type(screen.getByPlaceholderText("John Smith"), "Ada Lovelace");
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LeadCaptureForm consent (EBATT-BUGFIX-240)", () => {
  it("should render the report-only consent sentence with the privacy link and no marketing wording", () => {
    const { container } = renderForm();

    expect(screen.getByText(REPORT_CONSENT)).toBeInTheDocument();
    expect(container.querySelector('a[href="/privacy"]')).not.toBeNull();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    expect(screen.queryByText(/occasional updates/i)).toBeNull();
    expect(screen.queryByText(/battery engineering/i)).toBeNull();
  });

  it("should submit with report consent and reach the success state", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue({
      json: async () => ({ success: true }),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderForm();

    await fillContactFields(user);
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: /Download PDF Report/ }));

    expect(await screen.findByText("Thank You!")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/leads/capture");
    expect(JSON.parse(String(init?.body))).toMatchObject({ consent: true });
  });

  it("should block submit without consent", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderForm();

    await fillContactFields(user);
    await user.click(screen.getByRole("button", { name: /Download PDF Report/ }));

    expect(await screen.findByText("You must consent to receive your report")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should focus the email field once the delayed autofocus fires", async () => {
    renderForm();

    await waitFor(() =>
      expect(screen.getByPlaceholderText("you@company.com")).toHaveFocus(),
    );
  });
});
