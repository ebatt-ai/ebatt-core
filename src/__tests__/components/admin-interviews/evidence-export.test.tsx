// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 9 — the cohort export control (spec §3 step 6, amendments A8, A13).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * `href` is the shipped builder's output (the console-client.test.tsx shape). The control is two
 * plain links: it must never call that transport, which case 7 pins.
 *
 * A8: the identity box unticks ONE TASK after a click, not inside it, so the browser follows the
 * link with the box as it was when clicked. Case 8 reads the still-ticked state synchronously after
 * `fireEvent.click` (whose `act` would flush a synchronous reset) and the unticked state after
 * `waitFor`. Timers are real, so no clock fixture is needed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import EvidenceExport, {
  EXPORT_IDENTITY_NOTE, EXPORT_LIMIT_NOTE, EXPORT_OPEN_COHORT_TEXT, EXPORT_SUMMARY_NOTE,
} from "@/components/admin-interviews/EvidenceExport";
import { OPERATOR_RECORD_ROLE_NOTE, exportRequest } from "@/lib/interviews/operator-api";

/**
 * jsdom has no navigation: the default action is stopped at the window, after React's own handler.
 * Only an anchor's activation is stopped — a checkbox's toggle is a default action too.
 */
function stopNavigation(event: MouseEvent): void {
  if ((event.target as Element).closest("a") !== null) event.preventDefault();
}

beforeEach(() => {
  api.send.mockReset();
  window.addEventListener("click", stopNavigation);
});

afterEach(() => {
  window.removeEventListener("click", stopNavigation);
  cleanup();
});

/** The CSV link; every case that needs one has `canExport` and a cohort. */
const csvLink = (): HTMLElement => screen.getByRole("link", { name: "Download CSV" });
const jsonLink = (): HTMLElement => screen.getByRole("link", { name: "Download JSON" });
const identityBox = (): HTMLElement => screen.getByRole("checkbox", { name: /Include identity/ });

describe("EBATT-730 Sprint 9 — EvidenceExport", () => {
  it("case 1: without the gate only the role note shows, and there is nothing to follow", () => {
    render(<EvidenceExport cohortId="cohort-a" canExport={false} />);
    expect(screen.getByRole("region", { name: "Export" })).toBeInTheDocument();
    expect(screen.getByText(OPERATOR_RECORD_ROLE_NOTE)).toBeInTheDocument();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("case 2: with the gate and no cohort it asks for one, and offers nothing to follow", () => {
    render(<EvidenceExport cohortId={null} canExport />);
    expect(screen.getByText(EXPORT_OPEN_COHORT_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(OPERATOR_RECORD_ROLE_NOTE)).toBeNull();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("case 3: the two links carry the builder's paths with identity off", () => {
    render(<EvidenceExport cohortId="cohort-a" canExport />);
    expect(identityBox()).not.toBeChecked();
    expect(csvLink()).toHaveAttribute("href", exportRequest("cohort-a", "csv", false).path);
    expect(jsonLink()).toHaveAttribute("href", exportRequest("cohort-a", "json", false).path);
    expect(csvLink()).toHaveClass("ui-button");
    expect(jsonLink()).toHaveClass("ui-button");
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.queryByText(OPERATOR_RECORD_ROLE_NOTE)).toBeNull();
    expect(screen.queryByText(EXPORT_OPEN_COHORT_TEXT)).toBeNull();
  });

  it("case 4: A8 — each link opens a new tab and carries no download attribute", () => {
    render(<EvidenceExport cohortId="cohort-a" canExport />);
    for (const link of [csvLink(), jsonLink()]) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).not.toHaveAttribute("download");
    }
  });

  it("case 5: ticking identity moves both links to the identity-on paths", async () => {
    render(<EvidenceExport cohortId="cohort-a" canExport />);
    await userEvent.click(identityBox());
    expect(identityBox()).toBeChecked();
    expect(csvLink()).toHaveAttribute("href", exportRequest("cohort-a", "csv", true).path);
    expect(jsonLink()).toHaveAttribute("href", exportRequest("cohort-a", "json", true).path);
  });

  it("case 6: the three notes state the server's budgets and the model's words", () => {
    render(<EvidenceExport cohortId="cohort-a" canExport />);
    expect(screen.getByText(EXPORT_IDENTITY_NOTE)).toBeInTheDocument();
    expect(screen.getByText(EXPORT_LIMIT_NOTE)).toBeInTheDocument();
    expect(screen.getByText(EXPORT_SUMMARY_NOTE)).toBeInTheDocument();
    expect(EXPORT_LIMIT_NOTE).toContain("2,000");
    expect(EXPORT_LIMIT_NOTE).toContain("4,000,000");
    expect(EXPORT_SUMMARY_NOTE).toContain("never the respondent's words");
    expect(EXPORT_IDENTITY_NOTE).toBe(
      "Without identity, answer text can still name people or firms. "
      + "The export includes answers from in-progress responses.",
    );
  });

  it("case 8: A8 — the box is still ticked as the link is followed, and unticks one task later", async () => {
    render(<EvidenceExport cohortId="cohort-a" canExport />);
    await userEvent.click(identityBox());
    expect(identityBox()).toBeChecked();

    fireEvent.click(csvLink());
    expect(identityBox()).toBeChecked();
    expect(csvLink()).toHaveAttribute("href", exportRequest("cohort-a", "csv", true).path);

    await waitFor(() => expect(identityBox()).not.toBeChecked());
    expect(csvLink()).toHaveAttribute("href", exportRequest("cohort-a", "csv", false).path);
    expect(jsonLink()).toHaveAttribute("href", exportRequest("cohort-a", "json", false).path);
    expect(api.send).not.toHaveBeenCalled();
  });

  it("case 9: the JSON link resets the box too", async () => {
    render(<EvidenceExport cohortId="cohort-a" canExport />);
    await userEvent.click(identityBox());
    fireEvent.click(jsonLink());
    await waitFor(() => expect(identityBox()).not.toBeChecked());
    expect(api.send).not.toHaveBeenCalled();
  });
});
