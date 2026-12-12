// @vitest-environment jsdom
/**
 * ebatt-ai/ebatt#947 — "Import successful (0 records processed)", in green.
 *
 * The component chose green from `res.ok` alone, so a response that wrote
 * nothing was indistinguishable from a real success and `onImportSuccess` fired
 * anyway. Claim <-> effect parity (.claude/rules/quality-gates.md): the banner
 * must be derived from the PAYLOAD, and the per-row reasons must be shown.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { CsvImportExportButtons } from "@/components/batteries/CsvImportExportButtons";
import { deriveImportFeedback } from "@/components/batteries/import-feedback";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.useRealTimers();
});

/** Drive the hidden file input the Import button proxies to. */
async function uploadCsv(container: HTMLElement): Promise<void> {
  const input = container.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  const file = new File(["model_name\nX"], "rates.csv", { type: "text/csv" });
  Object.defineProperty(input, "files", { value: [file], writable: false });
  const { fireEvent } = await import("@testing-library/react");
  fireEvent.change(input);
}

function stubFetch(status: number, body: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }),
  );
}

describe("CsvImportExportButtons — #947 zero-row import", () => {
  it("does NOT render green when the response is a 422 with zero rows written", async () => {
    const onImportSuccess = vi.fn();
    stubFetch(422, {
      success: false,
      error: {
        type: "validation_error",
        message:
          "Imported 0 of 36 rows — nothing was saved. First error: Missing required headers: manufacturer",
        details: {
          result: {
            totalRows: 36,
            imported: 0,
            updated: 0,
            errors: [
              { row: 0, message: "Missing required headers: manufacturer" },
            ],
          },
        },
      },
    });

    const { container } = render(
      <CsvImportExportButtons onImportSuccess={onImportSuccess} />,
    );
    await uploadCsv(container);

    const banner = await screen.findByRole("status");
    expect(banner.className).not.toContain("text-green");
    expect(banner.textContent).toContain("Imported 0 of 36");
    expect(banner.textContent).toContain("Missing required headers");
    expect(onImportSuccess).not.toHaveBeenCalled();
  });

  it("does NOT render green when a 200 reports zero rows written", async () => {
    // Defence in depth: even if a route regresses to 200 on an empty import,
    // the component must not call it a success.
    const onImportSuccess = vi.fn();
    stubFetch(200, {
      success: true,
      result: {
        type: "discharge_rates",
        totalRows: 36,
        imported: 0,
        updated: 0,
        skipped: 36,
        errors: [
          {
            row: 2,
            field: "model_name",
            message: "Battery 'grid | Xtreme VR 12-80' not found in the 'ebatt' catalogue",
          },
        ],
      },
    });

    const { container } = render(
      <CsvImportExportButtons onImportSuccess={onImportSuccess} />,
    );
    await uploadCsv(container);

    const banner = await screen.findByRole("status");
    expect(banner.className).not.toContain("text-green");
    expect(banner.textContent).toContain("not found");
    expect(onImportSuccess).not.toHaveBeenCalled();
  });

  it("renders green and refreshes only when rows were actually written", async () => {
    const onImportSuccess = vi.fn();
    stubFetch(200, {
      success: true,
      result: {
        type: "discharge_rates",
        totalRows: 36,
        imported: 36,
        updated: 0,
        skipped: 0,
        errors: [],
      },
    });

    const { container } = render(
      <CsvImportExportButtons onImportSuccess={onImportSuccess} />,
    );
    await uploadCsv(container);

    const banner = await screen.findByRole("status");
    expect(banner.className).toContain("text-green");
    expect(banner.textContent).toContain("36");
    await waitFor(() => expect(onImportSuccess).toHaveBeenCalledTimes(1));
  });

  it("reports a PARTIAL import as partial, not as success", async () => {
    stubFetch(200, {
      success: true,
      result: {
        type: "discharge_rates",
        totalRows: 3,
        imported: 2,
        updated: 0,
        skipped: 1,
        errors: [{ row: 3, field: "amps", message: "amps must be positive" }],
      },
    });

    const { container } = render(<CsvImportExportButtons />);
    await uploadCsv(container);

    const banner = await screen.findByRole("status");
    expect(banner.className).not.toContain("text-green");
    expect(banner.textContent).toContain("2 of 3");
    expect(banner.textContent).toContain("1 not saved");
    expect(banner.textContent).toContain("amps must be positive");
  });

  it("never claims a rejection when every row was saved", async () => {
    // Observed on a real preview while verifying #947: DR-DUR-001 is
    // REPORT-ONLY, so a 36-row import with four 600-minute rows saved all 36
    // and still carried four errors. "36 of 36 saved, 4 rejected" asserts an
    // effect the code did not produce — the same parity defect #947 is about.
    stubFetch(200, {
      success: true,
      result: {
        type: "discharge_rates",
        totalRows: 36,
        imported: 36,
        updated: 0,
        skipped: 0,
        errors: Array.from({ length: 4 }, (_, i) => ({
          row: 10 + i * 9,
          field: "duration_minutes",
          message:
            "[DR-DUR-001] Duration 600 minutes outside valid range (1-480 minutes)",
        })),
      },
    });

    const { container } = render(<CsvImportExportButtons />);
    await uploadCsv(container);

    const banner = await screen.findByRole("status");
    expect(banner.textContent).not.toMatch(/reject/i);
    expect(banner.textContent).not.toMatch(/not saved/i);
    expect(banner.textContent).toContain("Imported all 36 rows");
    expect(banner.textContent).toContain("4 warnings");
    // Still not green: the operator must see the advisories.
    expect(banner.className).not.toContain("text-green");
  });
});

describe("CsvImportExportButtons — #947 discharge import is reachable", () => {
  it("offers a discharge-rates import type and posts ?type=discharge_rates", async () => {
    // DoD #1 cannot be met by any user action without this: before #947 no
    // component in the app ever posted ?type=discharge_rates.
    stubFetch(200, {
      success: true,
      result: {
        type: "discharge_rates",
        totalRows: 1,
        imported: 1,
        updated: 0,
        skipped: 0,
        errors: [],
      },
    });

    const { container } = render(
      <CsvImportExportButtons
        importTypes={[
          { label: "Batteries", importUrl: "/api/v1/batteries/import?type=batteries", exportUrl: "/api/v1/batteries/export?type=batteries" },
          { label: "Discharge rates", importUrl: "/api/v1/batteries/import?type=discharge_rates", exportUrl: "/api/v1/batteries/export?type=discharge_rates" },
        ]}
      />,
    );

    const { fireEvent } = await import("@testing-library/react");
    const select = screen.getByLabelText(/import type/i) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "1" } });

    await uploadCsv(container);

    await waitFor(() => {
      const url = (globalThis.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0][0] as string;
      expect(url).toContain("type=discharge_rates");
    });
  });
});

describe("CsvImportExportButtons — review_status notice (EBATT-704)", () => {
  const SINGULAR =
    "1 review_status value was ignored: an import never raises a review status; on components and cabinets a changed attested value returns a reviewed row to unreviewed.";

  it("derives the singular notice from ignoredReviewStatus", () => {
    const feedback = deriveImportFeedback(true, 200, {
      result: { totalRows: 1, imported: 1, errors: [], ignoredReviewStatus: 1 },
    });
    expect(feedback.notice).toBe(SINGULAR);
  });

  it("uses the plural for more than one ignored value", () => {
    const feedback = deriveImportFeedback(true, 200, {
      result: { totalRows: 2, imported: 2, errors: [], ignoredReviewStatus: 2 },
    });
    expect(feedback.notice).toBe(
      "2 review_status values were ignored: an import never raises a review status; on components and cabinets a changed attested value returns a reviewed row to unreviewed.",
    );
  });

  it("has no notice when the field is absent (a battery import) or on a failure", () => {
    const battery = deriveImportFeedback(true, 200, {
      result: { totalRows: 1, imported: 1, errors: [] },
    });
    expect(battery.notice).toBeNull();
    const failure = deriveImportFeedback(false, 400, {
      success: false,
      error: { type: "validation_error", message: "nope" },
    });
    expect(failure.notice).toBeNull();
  });

  it("renders the notice and keeps it past the 5 s auto-clear window", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubFetch(200, {
      success: true,
      result: {
        type: "components",
        totalRows: 1,
        imported: 1,
        updated: 0,
        skipped: 0,
        errors: [],
        ignoredReviewStatus: 1,
      },
    });

    const { container } = render(<CsvImportExportButtons />);
    await uploadCsv(container);

    const notice = await screen.findByTestId("import-review-status-notice");
    expect(notice.textContent).toBe(SINGULAR);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.getByTestId("import-review-status-notice")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("still auto-clears a clean success without a notice", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubFetch(200, {
      success: true,
      result: {
        type: "components",
        totalRows: 1,
        imported: 1,
        updated: 0,
        skipped: 0,
        errors: [],
        ignoredReviewStatus: 0,
      },
    });

    const { container } = render(<CsvImportExportButtons />);
    await uploadCsv(container);
    await screen.findByRole("status");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.queryByRole("status")).toBeNull();
    vi.useRealTimers();
  });
});
