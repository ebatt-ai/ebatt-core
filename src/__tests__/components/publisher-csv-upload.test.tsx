// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 4: PublisherCsvUpload.
 *
 * `fetch` is stubbed per URL. Proves Preview posts the file text with
 * `mode=preview&data_vintage=…` as text/csv, Confirm re-sends the SAME text with
 * the preview hash and cannot double-fire while pending, every confirm outcome
 * reaches `onConfirmOutcome` (server message verbatim) and clears the preview,
 * a 400 preview shows the message with no confirm possible, an invalid vintage
 * disables Preview with a hint and sends nothing, and a file/vintage change or
 * Discard drops the preview without a request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherCsvUpload from "@/components/publisher/PublisherCsvUpload";
import type { PublisherUploadView } from "@/lib/dc-systems/publisher-console-client";

const CSV = "system_code,battery_voltage\nPB-1,48\n";
const PREVIEW_PATH = "/api/v1/publisher/standard-systems/upload?mode=preview&data_vintage=2026";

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

const okUpload = (result: PublisherUploadView) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, result }),
});

const denyJson = (status: number, message: string, details?: unknown) => ({
  ok: false,
  status,
  json: async () => ({ success: false, error: { message, details } }),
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

/** jsdom 29 implements File.text(); Fallback B covers a runtime without it. */
function csvFile(text: string, name = "range.csv"): File {
  const file = new File([text], name, { type: "text/csv" });
  if (typeof file.text !== "function") {
    Object.defineProperty(file, "text", { value: async () => text });
  }
  return file;
}

function chooseFile(text = CSV, name = "range.csv"): void {
  const input = screen.getByLabelText("CSV file");
  fireEvent.change(input, { target: { files: [csvFile(text, name)] } });
}

async function setVintage(value: string): Promise<void> {
  fireEvent.change(screen.getByLabelText("Data vintage"), { target: { value } });
}

async function previewWithFile(text = CSV, vintage = "2026"): Promise<void> {
  chooseFile(text);
  await setVintage(vintage);
  await waitFor(() => expect(screen.getByRole("button", { name: "Preview" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  await waitFor(() => expect(mockFetch).toHaveBeenCalled());
}

function renderUpload(onConfirmOutcome: (message: string) => void = () => {}): void {
  render(<PublisherCsvUpload onConfirmOutcome={onConfirmOutcome} />);
}

describe("PublisherCsvUpload (EBATT-680 Sprint 4)", () => {
  it("T4.1 posts the file text as text/csv to the preview URL", async () => {
    mockFetch.mockResolvedValue(okUpload(makeView()));
    renderUpload();
    await previewWithFile();

    expect(mockFetch.mock.calls[0][0]).toBe(PREVIEW_PATH);
    expect(mockFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: CSV,
      credentials: "include",
      cache: "no-store",
    });
    expect(await screen.findByRole("button", { name: "Confirm changes" })).toBeInTheDocument();
  });

  it("T4.2 confirms once with the same text and the preview hash", async () => {
    let resolveConfirm: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolveConfirm = resolve;
    });
    mockFetch.mockImplementation((url: string) =>
      url.includes("mode=preview")
        ? Promise.resolve(okUpload(makeView()))
        : pending,
    );
    const onConfirmOutcome = vi.fn();
    renderUpload(onConfirmOutcome);
    await previewWithFile();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm changes" }));
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const [confirmPath, confirmInit] = mockFetch.mock.calls[1];
    expect(confirmPath).toBe(
      `/api/v1/publisher/standard-systems/upload?mode=confirm&previewHash=${"a".repeat(64)}&data_vintage=2026`,
    );
    expect(confirmInit).toMatchObject({
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: CSV,
    });

    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect(mockFetch).toHaveBeenCalledTimes(2);

    resolveConfirm(okUpload(makeView({ mode: "confirm", written: true })));
    await waitFor(() =>
      expect(onConfirmOutcome).toHaveBeenCalledWith(
        "Written. The list below shows each row's status.",
      ),
    );
  });

  it("T4.6 passes a stale 409 message through and removes the preview", async () => {
    const stale = "The catalogue changed since the preview — preview again; nothing written";
    mockFetch.mockImplementation((url: string) =>
      url.includes("mode=preview")
        ? Promise.resolve(okUpload(makeView()))
        : Promise.resolve(denyJson(409, stale)),
    );
    const onConfirmOutcome = vi.fn();
    renderUpload(onConfirmOutcome);
    await previewWithFile();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm changes" }));

    await waitFor(() => expect(onConfirmOutcome).toHaveBeenCalledWith(stale));
    expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument();
  });

  it("T4.6 passes the partial 409 message through and removes the preview (A5)", async () => {
    const partial =
      "The catalogue changed during the write: only part of the confirmed change applied — preview again to see the current state";
    mockFetch.mockImplementation((url: string) =>
      url.includes("mode=preview")
        ? Promise.resolve(okUpload(makeView()))
        : Promise.resolve(denyJson(409, partial)),
    );
    const onConfirmOutcome = vi.fn();
    renderUpload(onConfirmOutcome);
    await previewWithFile();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm changes" }));

    await waitFor(() => expect(onConfirmOutcome).toHaveBeenCalledWith(partial));
    expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument();
  });

  it("T4.7 shows a 400 preview message in an alert and offers no confirm", async () => {
    const message = "Validation failed — nothing written";
    mockFetch.mockResolvedValue(
      denyJson(400, message, { errors: [{ row: 1, field: "battery_voltage", message: "bad" }] }),
    );
    renderUpload();
    await previewWithFile();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("T4.8 disables Preview and shows the hint for an invalid vintage without a request", async () => {
    renderUpload();
    chooseFile();
    await setVintage("26");

    expect(
      await screen.findByText("Data vintage must be a year (2026) or a range (2025-2026)."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("T4.8 keeps Preview disabled until a file is chosen", async () => {
    renderUpload();
    await setVintage("2026");

    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("T4.15 drops the preview on a vintage or file change and on Discard, without fetching", async () => {
    mockFetch.mockResolvedValue(okUpload(makeView()));
    renderUpload();
    await previewWithFile();
    expect(await screen.findByRole("button", { name: "Confirm changes" })).toBeInTheDocument();

    await setVintage("2025-2026");
    expect(screen.queryByRole("button", { name: "Confirm changes" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("publisher-upload-preview")).not.toBeInTheDocument();

    await setVintage("2026");
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("button", { name: "Confirm changes" })).toBeInTheDocument();
    const callsAfterPreview = mockFetch.mock.calls.length;

    chooseFile("system_code,battery_voltage\nPB-2,48\n", "other.csv");
    expect(screen.queryByTestId("publisher-upload-preview")).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(callsAfterPreview);

    await waitFor(() => expect(screen.getByRole("button", { name: "Preview" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard preview" }));
    expect(screen.queryByTestId("publisher-upload-preview")).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(callsAfterPreview + 1);
  });

  it("T4.16 states the range consequence before any preview", () => {
    renderUpload();
    expect(
      screen.getByText(/live codes that are not in the file are withdrawn/),
    ).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
