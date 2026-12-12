// @vitest-environment jsdom
/**
 * EBATT-919 Sprint 4 — the "Ask for it" feedback prefill (SPEC §5 Sprint 4 cases 1-3,
 * operator amendment: the title is `Build: {entry name}`).
 *
 * The real FeedbackProvider, FeedbackPanel and FeatureActions run; only `fetch` (the panel's auth
 * check) is stubbed. The title input has no label association, so it is found by its placeholder
 * ("What would you like to see?" for Suggestion, "What went wrong?" for Bug).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { FeedbackProvider, useFeedback } from "@/components/feedback/FeedbackProvider";
import FeedbackPanel from "@/components/feedback/FeedbackPanel";
import { FeatureActions } from "@/app/features/FeatureActions";
import { FEATURE_ENTRIES } from "@/lib/marketing/features";
import { resolveFeature } from "@/lib/marketing/features/resolve";
import type { FeatureSwitchValues } from "@/lib/marketing/features/types";

const SUGGESTION_PLACEHOLDER = "What would you like to see?";

const ALL_OFF: FeatureSwitchValues = {
  engineeringCharge: false,
  letterOfIntent: false,
  vendorStatements: false,
  reviewedDesign: false,
};

function SeedHarness(): React.ReactElement {
  const { open } = useFeedback();
  return (
    <div>
      <button type="button" onClick={() => open("suggestion", "Build: X")}>seed</button>
      <button type="button" onClick={() => open()}>reset</button>
    </div>
  );
}

function titleInput(): HTMLInputElement {
  return screen.getByPlaceholderText(SUGGESTION_PLACEHOLDER) as HTMLInputElement;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EBATT-919 /features — feedback prefill", () => {
  it("should open on the Suggestion tab with the seeded title", async () => {
    render(
      <FeedbackProvider>
        <SeedHarness />
        <FeedbackPanel />
      </FeedbackProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "seed" }));
    const input = (await screen.findByPlaceholderText(SUGGESTION_PLACEHOLDER)) as HTMLInputElement;
    expect(input).toHaveValue("Build: X");
  });

  it("should clear a previous seed when the panel opens with no title", async () => {
    render(
      <FeedbackProvider>
        <SeedHarness />
        <FeedbackPanel />
      </FeedbackProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "seed" }));
    await screen.findByPlaceholderText(SUGGESTION_PLACEHOLDER);
    expect(titleInput()).toHaveValue("Build: X");

    await userEvent.click(screen.getByRole("button", { name: "reset" }));
    await waitFor(() => expect(titleInput()).toHaveValue(""));
  });

  it("should prefill from the real 'Ask for it' action on own-cabinets", async () => {
    const entry = FEATURE_ENTRIES.find((candidate) => candidate.id === "own-cabinets");
    if (!entry) throw new Error("own-cabinets entry missing");
    const feature = resolveFeature(entry, ALL_OFF);

    render(
      <FeedbackProvider>
        <FeatureActions feature={feature} />
        <FeedbackPanel />
      </FeedbackProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Ask for it" }));
    const input = (await screen.findByPlaceholderText(SUGGESTION_PLACEHOLDER)) as HTMLInputElement;
    expect(input).toHaveValue("Build: A vendor's own cabinet ranges");
  });
});
