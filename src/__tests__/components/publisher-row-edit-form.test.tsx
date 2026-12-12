// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 5: PublisherRowEditForm.
 *
 * `fetch` is stubbed per URL (the publisher-csv-upload.test.tsx pattern). Proves
 * Preview posts the whole prefilled row as JSON to `mode=preview` with no
 * `data_vintage` query, an unchanged preview offers no Confirm, a changed field
 * sends that field and shows the diff, Confirm re-sends the SAME previewed body
 * with its hash and cannot double-fire, every confirm outcome reaches
 * `onConfirmOutcome` (server message verbatim) and clears the preview, a 400
 * preview shows the message with no confirm possible, a field edit or Discard
 * drops the preview, system_code is read-only, Cancel sends nothing, and an
 * invalid vintage disables Preview with a hint.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherRowEditForm from "@/components/publisher/PublisherRowEditForm";
import type { PublisherUploadView } from "@/lib/dc-systems/publisher-console-client";
import { formValuesToRow, rowToFormValues } from "@/lib/dc-systems/publisher-row-form";
import { makeDcSystemRow } from "@/__tests__/fixtures/publisher-dc-system-row";

const PREVIEW_PATH = "/api/v1/publisher/standard-systems/upload?mode=preview";
const PREVIEW_HASH = "a".repeat(64);

const ROW = makeDcSystemRow({
  system_code: "PB-1",
  charger_input_supply: 3,
  data_vintage: "2025-2026",
  market_countries: '["AU","NZ"]',
  weight_kg: 120.5,
  battery_model: "PB-BAT-1",
});

const EXPECTED_BODY = {
  dataVintage: "2025-2026",
  row: formValuesToRow(rowToFormValues(ROW)),
};

function makeView(overrides: Partial<PublisherUploadView> = {}): PublisherUploadView {
  return {
    mode: "preview",
    dataVintage: "2025-2026",
    counts: { new: 1, changed: 0, unchanged: 0, withdrawn: 0 },
    diff: { new: [{ systemCode: "PB-1", version: 2 }], changed: [], unchanged: [], withdrawn: [] },
    warnings: [],
    firstPublication: false,
    previewHash: PREVIEW_HASH,
    written: false,
    ...overrides,
  };
}

const okUpload = (result: PublisherUploadView) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, result }),
});

const denyJson = (status: number, message: string) => ({
  ok: false,
  status,
  json: async () => ({ success: false, error: { message } }),
});

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderForm(
  onConfirmOutcome: (message: string) => void = () => {},
  onCancel: () => void = () => {},
): void {
  render(
    <PublisherRowEditForm row={ROW} onConfirmOutcome={onConfirmOutcome} onCancel={onCancel} />,
  );
}

async function preview(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Preview change" }));
  await waitFor(() => expect(mockFetch).toHaveBeenCalled());
}

describe("PublisherRowEditForm (EBATT-680 Sprint 5)", () => {
  it("T5.4 posts the prefilled row as JSON to mode=preview with no data_vintage query", async () => {
    mockFetch.mockResolvedValue(okUpload(makeView()));
    renderForm();
    await preview();

    expect(mockFetch.mock.calls[0][0]).toBe(PREVIEW_PATH);
    expect(mockFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      cache: "no-store",
    });
    expect(JSON.parse(String(mockFetch.mock.calls[0][1].body))).toStrictEqual(EXPECTED_BODY);
  });

  it("T5.4b an unchanged preview offers no Confirm", async () => {
    mockFetch.mockResolvedValue(
      okUpload(
        makeView({
          counts: { new: 0, changed: 0, unchanged: 1, withdrawn: 0 },
          diff: { new: [], changed: [], unchanged: ["PB-1"], withdrawn: [] },
        }),
      ),
    );
    renderForm();
    await preview();

    expect(await screen.findByText("No changes to write.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm changes" })).toBeDisabled();
  });

  it("T5.5 a changed field sends that value and shows the changed field list", async () => {
    mockFetch.mockResolvedValue(
      okUpload(
        makeView({
          counts: { new: 0, changed: 1, unchanged: 0, withdrawn: 0 },
          diff: {
            new: [],
            changed: [{ systemCode: "PB-1", version: 2, fields: ["battery_capacity_amp_hours"] }],
            unchanged: [],
            withdrawn: [],
          },
        }),
      ),
    );
    renderForm();
    fireEvent.change(screen.getByLabelText("Battery capacity (Ah)"), { target: { value: "220" } });
    await preview();

    const body = JSON.parse(String(mockFetch.mock.calls[0][1].body)) as {
      row: Record<string, string>;
    };
    expect(body.row.battery_capacity_amp_hours).toBe("220");
    expect(await screen.findByText("PB-1: battery_capacity_amp_hours")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm changes" })).toBeEnabled();
    expect(screen.queryByText(/live codes that are not in the file are withdrawn/)).not.toBeInTheDocument();
  });

  it("T5.5b confirms once with the previewed body and hash, then reports written", async () => {
    let resolveConfirm: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolveConfirm = resolve;
    });
    mockFetch.mockImplementation((url: string) =>
      url.includes("mode=preview")
        ? Promise.resolve(
            okUpload(
              makeView({
                counts: { new: 0, changed: 1, unchanged: 0, withdrawn: 0 },
                diff: {
                  new: [],
                  changed: [{ systemCode: "PB-1", version: 2, fields: ["battery_capacity_amp_hours"] }],
                  unchanged: [],
                  withdrawn: [],
                },
              }),
            ),
          )
        : pending,
    );
    const onConfirmOutcome = vi.fn();
    renderForm(onConfirmOutcome);
    await preview();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm changes" }));
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const [confirmPath, confirmInit] = mockFetch.mock.calls[1];
    expect(confirmPath).toBe(
      `/api/v1/publisher/standard-systems/upload?mode=confirm&previewHash=${PREVIEW_HASH}`,
    );
    expect(JSON.parse(String(confirmInit.body))).toStrictEqual(EXPECTED_BODY);

    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect(mockFetch).toHaveBeenCalledTimes(2);

    resolveConfirm(okUpload(makeView({ mode: "confirm", written: true })));
    await waitFor(() =>
      expect(onConfirmOutcome).toHaveBeenCalledWith(
        "Written. The list below shows the row's status.",
      ),
    );
  });

  it.each([
    ["a stale 409", "The catalogue changed since the preview — preview again; nothing written"],
    [
      "a partial 409",
      "The catalogue changed during the write: only part of the confirmed change applied — preview again to see the current state",
    ],
  ])("T5.5c passes %s to onConfirmOutcome and removes the preview (A5)", async (_label, message) => {
    mockFetch.mockImplementation((url: string) =>
      url.includes("mode=preview")
        ? Promise.resolve(
            okUpload(
              makeView({
                counts: { new: 0, changed: 1, unchanged: 0, withdrawn: 0 },
                diff: {
                  new: [],
                  changed: [{ systemCode: "PB-1", version: 2, fields: ["battery_capacity_amp_hours"] }],
                  unchanged: [],
                  withdrawn: [],
                },
              }),
            ),
          )
        : Promise.resolve(denyJson(409, message)),
    );
    const onConfirmOutcome = vi.fn();
    renderForm(onConfirmOutcome);
    await preview();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm changes" }));

    await waitFor(() => expect(onConfirmOutcome).toHaveBeenCalledWith(message));
    expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument();
  });

  it("T5.5d shows a 400 preview message in an alert and offers no confirm", async () => {
    const message = "Validation failed — nothing written";
    mockFetch.mockResolvedValue(denyJson(400, message));
    renderForm();
    await preview();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("T5.5d editing any field after a preview removes it without fetching", async () => {
    mockFetch.mockResolvedValue(
      okUpload(
        makeView({
          counts: { new: 0, changed: 1, unchanged: 0, withdrawn: 0 },
          diff: {
            new: [],
            changed: [{ systemCode: "PB-1", version: 2, fields: ["battery_capacity_amp_hours"] }],
            unchanged: [],
            withdrawn: [],
          },
        }),
      ),
    );
    renderForm();
    await preview();
    expect(await screen.findByRole("button", { name: "Confirm changes" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Battery capacity (Ah)"), { target: { value: "230" } });

    expect(screen.queryByTestId("publisher-upload-preview")).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("T5.6 shows system_code read-only and Cancel sends nothing", () => {
    const onCancel = vi.fn();
    renderForm(() => {}, onCancel);

    const codeInput = screen.getByLabelText("System code");
    expect(codeInput).toHaveValue("PB-1");
    expect(codeInput).toHaveAttribute("readonly");

    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("T5.6b disables Preview and shows the hint for an invalid vintage without a request", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Data vintage"), { target: { value: "26" } });

    expect(
      await screen.findByText("Data vintage must be a year (2026) or a range (2025-2026)."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview change" })).toBeDisabled();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
