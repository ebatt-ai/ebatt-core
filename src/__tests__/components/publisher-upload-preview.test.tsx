// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 4: PublisherUploadPreview.
 *
 * Proves the counts list (including the A2 "Live rows withdrawn" label), the
 * changed-fields and non-blocking warning lists, the range-withdraw sentence
 * with de-duplicated codes (range scope only), the first-publication sentence,
 * the nothing-to-write state, and the two button outcomes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherUploadPreview from "@/components/publisher/PublisherUploadPreview";
import type { PublisherUploadView } from "@/lib/dc-systems/publisher-console-client";

function makeView(overrides: Partial<PublisherUploadView> = {}): PublisherUploadView {
  return {
    mode: "preview",
    dataVintage: "2026",
    counts: { new: 1, changed: 0, unchanged: 0, withdrawn: 0 },
    diff: {
      new: [{ systemCode: "PB-1", version: 1 }],
      changed: [],
      unchanged: [],
      withdrawn: [],
    },
    warnings: [],
    firstPublication: false,
    previewHash: "a".repeat(64),
    written: false,
    ...overrides,
  };
}

function renderPreview(
  view: PublisherUploadView,
  options: {
    scope?: "range" | "rows";
    busy?: boolean;
    onConfirm?: () => void;
    onCancel?: () => void;
  } = {},
): void {
  render(
    <PublisherUploadPreview
      view={view}
      scope={options.scope ?? "range"}
      busy={options.busy ?? false}
      onConfirm={options.onConfirm ?? (() => {})}
      onCancel={options.onCancel ?? (() => {})}
    />,
  );
}

afterEach(cleanup);

describe("PublisherUploadPreview (EBATT-680 Sprint 4)", () => {
  it("T4.3 names each withdrawn code once in a range preview and never in rows scope", () => {
    const view = makeView({
      counts: { new: 0, changed: 0, unchanged: 0, withdrawn: 3 },
      diff: {
        new: [],
        changed: [],
        unchanged: [],
        withdrawn: [
          { systemCode: "PB-9", id: 1, version: 1 },
          { systemCode: "PB-9", id: 2, version: 2 },
          { systemCode: "PB-8", id: 3, version: 1 },
        ],
      },
    });

    renderPreview(view, { scope: "range" });
    expect(
      screen.getByText(
        "These live codes are not in the file and will be withdrawn: PB-9, PB-8.",
      ),
    ).toBeInTheDocument();

    cleanup();
    renderPreview(view, { scope: "rows" });
    expect(
      screen.queryByText(/These live codes are not in the file and will be withdrawn/),
    ).not.toBeInTheDocument();
  });

  it("T4.4 renders the operator-review sentence only for a first publication", () => {
    renderPreview(makeView({ firstPublication: true }));
    expect(
      screen.getByText(
        "Your organisation's first publication waits for operator review before buyers see it.",
      ),
    ).toBeInTheDocument();

    cleanup();
    renderPreview(makeView({ firstPublication: false }));
    expect(screen.queryByText(/first publication waits for operator review/)).not.toBeInTheDocument();
  });

  it("T4.5 disables Confirm and says there is nothing to write when every action count is 0", () => {
    renderPreview(
      makeView({
        counts: { new: 0, changed: 0, unchanged: 2, withdrawn: 0 },
        diff: { new: [], changed: [], unchanged: ["PB-1", "PB-2"], withdrawn: [] },
      }),
    );

    expect(screen.getByRole("button", { name: "Confirm changes" })).toBeDisabled();
    expect(screen.getByText("No changes to write.")).toBeInTheDocument();
  });

  it("T4.5b renders the counts in order, changed fields and non-blocking warnings", () => {
    renderPreview(
      makeView({
        counts: { new: 1, changed: 1, unchanged: 2, withdrawn: 3 },
        diff: {
          new: [{ systemCode: "PB-1", version: 1 }],
          changed: [
            {
              systemCode: "PB-1",
              version: 2,
              fields: ["battery_capacity_amp_hours", "data_vintage"],
            },
          ],
          unchanged: ["PB-2", "PB-3"],
          withdrawn: [{ systemCode: "PB-9", id: 9, version: 1 }],
        },
        warnings: [{ systemCode: "PB-1", code: "low_capacity", message: "Capacity looks low." }],
      }),
    );

    const preview = screen.getByTestId("publisher-upload-preview");
    const labels = [...preview.querySelectorAll("dt")].map((node) => node.textContent);
    const values = [...preview.querySelectorAll("dd")].map((node) => node.textContent);
    expect(labels).toEqual([
      "New codes",
      "Changed codes",
      "Unchanged codes",
      "Live rows withdrawn",
    ]);
    expect(values).toEqual(["1", "1", "2", "3"]);

    expect(
      screen.getByText("PB-1: battery_capacity_amp_hours, data_vintage"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Plausibility warnings (not blocking)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("PB-1: Capacity looks low.")).toBeInTheDocument();
  });

  it("T4.5c calls onConfirm and onCancel, and disables both while busy", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    renderPreview(makeView(), { onConfirm, onCancel });

    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Discard preview" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    cleanup();
    renderPreview(makeView(), { busy: true, onConfirm, onCancel });
    expect(screen.getByRole("button", { name: "Confirm changes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard preview" })).toBeDisabled();
  });
});
