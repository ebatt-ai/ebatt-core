// @vitest-environment jsdom
/**
 * EBATT-873 Sprint 1, amendment 4: the transmittal-issue form tells the sender
 * what the recipient will see. One unconditional notice, no fetch on render and
 * no change to submit enablement.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import IssueTransmittalModal from "@/components/documents/IssueTransmittalModal";

afterEach(() => {
  cleanup();
});

describe("IssueTransmittalModal — sender notice", () => {
  it("renders the issuer-identity notice exactly once and does not fetch on render", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <IssueTransmittalModal
        projectId="proj-873"
        selectedDocIds={[]}
        userId="u_ebatt873_issuer"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    const notices = screen.getAllByTestId("issuer-identity-notice");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toHaveTextContent("The recipient will see your name and company.");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
