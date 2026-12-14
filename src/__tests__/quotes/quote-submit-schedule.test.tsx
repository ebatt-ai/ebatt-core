// @vitest-environment jsdom
/**
 * EBATT-668 Sprint 3 — the submit panel files the equipment schedule.
 *
 * Proves: a non-equipment submit behaves exactly as before and never loads the filer module; an
 * equipment 200 shows the filing state and calls `onSubmitted` once after the filer resolves;
 * a filing failure is reported as a filing failure (Retry filing / Continue without filing,
 * no submit button) and can never surface as a submit error; a rejected filer is logged once with
 * a string message; a submit non-2xx still shows the envelope message and never calls the filer;
 * and the in-file `EQUIPMENT_RACK_SOURCE` equals the exported contract constant while the panel
 * carries no static import of the filer, the contract or React-PDF.
 *
 * EBATT-672 Sprint 1 adds the RFQ filer (`./fileRfqDocument`) ahead of the schedule: it runs for any
 * 200 whose quote has a project, and a retry never re-files an already-filed RFQ document.
 *
 * Does NOT prove the real filer or the browser PDF render: `fileEquipmentSchedule` is mocked here
 * (SPEC §5 Sprint 3 test 1–4; the real browser path is the manual §8.2 check after Sprint 5).
 *
 * TEST ORDER IS LOAD-BEARING: the mock factory runs only on the module's first import, so test 1
 * (which asserts the factory was never called) must stay first in the file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

const h = vi.hoisted(() => ({
  factory: vi.fn(),
  filer: vi.fn(),
  rfqFactory: vi.fn(),
  rfqFiler: vi.fn(),
}));
vi.mock("@/components/quotes/fileEquipmentSchedule", () => {
  h.factory();
  return { fileEquipmentSchedule: h.filer };
});
vi.mock("@/components/quotes/fileRfqDocument", () => {
  h.rfqFactory();
  return { fileRfqDocument: h.rfqFiler };
});

import QuoteSubmitSection from "@/components/quotes/QuoteSubmitSection";
import { EQUIPMENT_SOURCE_TYPE } from "@/lib/quotes/equipment-rfq";

const QUOTE_ID = "qr_1";
const UUID = "11111111-2222-4333-8444-555555555555";
const NON_EQUIPMENT = { quote: { id: QUOTE_ID, sourceType: "ieee485" }, matchResults: null, routing: null };
const NON_EQUIPMENT_PROJECT = {
  quote: { id: QUOTE_ID, sourceType: "ieee485", projectId: UUID },
  matchResults: null,
  routing: null,
};
const EQUIPMENT = {
  quote: { id: QUOTE_ID, sourceType: "equipment_rack", projectId: UUID },
  matchResults: null,
  routing: null,
};
const FILING_TEXT = "Request sent. Filing the project documents…";
const SUBMIT_LABEL = "Submit Request";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function stubSubmit(status = 200, result: unknown = NON_EQUIPMENT): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ success: status < 300, result }, status)),
  );
}

function renderSection(): { onSubmitted: ReturnType<typeof vi.fn>; onSent: ReturnType<typeof vi.fn> } {
  const onSubmitted = vi.fn();
  const onSent = vi.fn();
  render(<QuoteSubmitSection quoteId={QUOTE_ID} onSubmitted={onSubmitted} onSent={onSent} />);
  return { onSubmitted, onSent };
}

function clickSubmit(): void {
  fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
}

beforeEach(() => {
  h.factory.mockClear();
  h.filer.mockReset();
  h.rfqFactory.mockClear();
  h.rfqFiler.mockReset();
  h.rfqFiler.mockResolvedValue({ kind: "filed", docRegisterId: "dr_1" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-668 Sprint 3 — submit panel files the equipment schedule", () => {
  it("1: a non-equipment submit calls onSubmitted and never imports the filer", async () => {
    stubSubmit(200, NON_EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(onSubmitted).toHaveBeenCalledWith(NON_EQUIPMENT);
    expect(h.filer).not.toHaveBeenCalled();
    expect(h.rfqFiler).not.toHaveBeenCalled();
    // The filer module's factory must not have run: no import, no equipment contract, no React-PDF.
    expect(h.factory).not.toHaveBeenCalled();
    // NON_EQUIPMENT has no projectId, so the RFQ filer module is never imported either.
    expect(h.rfqFactory).not.toHaveBeenCalled();
  });

  it("2: an equipment submit shows the filing state, then calls onSubmitted after the filer", async () => {
    let resolveFiler: (value: unknown) => void = () => undefined;
    const deferred = new Promise((resolve) => {
      resolveFiler = resolve;
    });
    h.filer.mockReturnValue(deferred);
    stubSubmit(200, EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(await screen.findByText(FILING_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: SUBMIT_LABEL })).toBeNull();
    expect(onSubmitted).not.toHaveBeenCalled();

    resolveFiler({ kind: "filed", docId: "d1", scheduleId: "s1" });

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(onSubmitted).toHaveBeenCalledWith(EQUIPMENT);
    expect(h.filer).toHaveBeenCalledTimes(1);
    expect(h.filer).toHaveBeenCalledWith(QUOTE_ID);
  });

  it("2b: a skipped filer outcome still moves the page on", async () => {
    h.filer.mockResolvedValue({ kind: "skipped", reason: "no_project" });
    stubSubmit(200, EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(onSubmitted).toHaveBeenCalledWith(EQUIPMENT);
  });

  it("3a: a failed filing shows the reason and both actions, and Retry files again", async () => {
    h.filer.mockResolvedValueOnce({ kind: "failed", message: "Upload failed (500)" });
    h.filer.mockResolvedValue({ kind: "filed", docId: "d1", scheduleId: "s1" });
    stubSubmit(200, EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(
      await screen.findByText(
        "Your request was sent. The equipment schedule was not filed: Upload failed (500)",
      ),
    ).toBeInTheDocument();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: SUBMIT_LABEL })).toBeNull();
    expect(screen.queryByText("Edit Draft")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry filing" }));

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(onSubmitted).toHaveBeenCalledWith(EQUIPMENT);
    expect(h.filer).toHaveBeenCalledTimes(2);
  });

  it("3b: Continue without filing moves on without another filer call", async () => {
    h.filer.mockResolvedValue({ kind: "failed", message: "Upload failed (500)" });
    stubSubmit(200, EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    const continueButton = await screen.findByRole("button", {
      name: "Continue without filing",
    });
    fireEvent.click(continueButton);

    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(onSubmitted).toHaveBeenCalledWith(EQUIPMENT);
    expect(h.filer).toHaveBeenCalledTimes(1);
  });

  it("3c: a rejected filer is reported and logged once with a string message", async () => {
    h.filer.mockRejectedValue(new Error("chunk load failed"));
    stubSubmit(200, EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(
      await screen.findByText(
        "Your request was sent. The equipment schedule was not filed: chunk load failed",
      ),
    ).toBeInTheDocument();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String((console.error as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(logged).toEqual({
      event: "equipment_schedule_file_failed",
      rfqId: QUOTE_ID,
      error: "chunk load failed",
    });
  });

  it("3d: a submit non-2xx still shows the submit error and never calls the filer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { success: false, error: { message: "This quote has already been submitted." } },
          409,
        ),
      ),
    );
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(await screen.findByText("This quote has already been submitted.")).toBeInTheDocument();
    expect(h.filer).not.toHaveBeenCalled();
    expect(h.rfqFiler).not.toHaveBeenCalled();
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it("7: a non-equipment submit with a project files the RFQ document, then calls onSubmitted", async () => {
    let resolveRfq: (value: unknown) => void = () => undefined;
    const deferred = new Promise((resolve) => {
      resolveRfq = resolve;
    });
    h.rfqFiler.mockReturnValue(deferred);
    stubSubmit(200, NON_EQUIPMENT_PROJECT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(await screen.findByText(FILING_TEXT)).toBeInTheDocument();
    expect(h.rfqFiler).toHaveBeenCalledTimes(1);
    expect(h.rfqFiler).toHaveBeenCalledWith(QUOTE_ID, expect.anything());
    expect(onSubmitted).not.toHaveBeenCalled();

    resolveRfq({ kind: "filed", docRegisterId: "dr_1" });

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(onSubmitted).toHaveBeenCalledWith(NON_EQUIPMENT_PROJECT);
    expect(h.filer).not.toHaveBeenCalled();
  });

  it("8: an equipment submit files the RFQ document before the schedule", async () => {
    h.filer.mockResolvedValue({ kind: "filed", docId: "d1", scheduleId: "s1" });
    stubSubmit(200, EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(h.rfqFiler).toHaveBeenCalledTimes(1);
    expect(h.filer).toHaveBeenCalledTimes(1);
    expect(h.rfqFiler.mock.invocationCallOrder[0]).toBeLessThan(
      h.filer.mock.invocationCallOrder[0],
    );
  });

  it("9: a failed RFQ filing shows the reason and both actions, and Retry files again", async () => {
    h.rfqFiler.mockResolvedValueOnce({ kind: "failed", message: "Upload failed (500)" });
    stubSubmit(200, NON_EQUIPMENT_PROJECT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(
      await screen.findByText(
        "Your request was sent. The request document was not filed: Upload failed (500)",
      ),
    ).toBeInTheDocument();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: SUBMIT_LABEL })).toBeNull();
    expect(screen.getByRole("button", { name: "Retry filing" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue without filing" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry filing" }));

    await waitFor(() => expect(h.rfqFiler).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(h.filer).not.toHaveBeenCalled();
  });

  it("10: a retry after a schedule failure does not re-file the RFQ document", async () => {
    h.filer.mockResolvedValueOnce({ kind: "failed", message: "Upload failed (500)" });
    h.filer.mockResolvedValue({ kind: "filed", docId: "d1", scheduleId: "s1" });
    stubSubmit(200, EQUIPMENT);
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(
      await screen.findByText(
        "Your request was sent. The equipment schedule was not filed: Upload failed (500)",
      ),
    ).toBeInTheDocument();
    expect(h.rfqFiler).toHaveBeenCalledTimes(1);
    expect(onSubmitted).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Retry filing" }));

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(h.rfqFiler).toHaveBeenCalledTimes(1);
    expect(h.filer).toHaveBeenCalledTimes(2);
  });

  it("11: a submit non-2xx shows the submit error and calls neither filer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { success: false, error: { message: "This quote has already been submitted." } },
          409,
        ),
      ),
    );
    const { onSubmitted } = renderSection();

    clickSubmit();

    expect(await screen.findByText("This quote has already been submitted.")).toBeInTheDocument();
    expect(h.rfqFiler).not.toHaveBeenCalled();
    expect(h.filer).not.toHaveBeenCalled();
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it("12: onSent fires once with the submit data before the filer and onSubmitted only after it (EBATT-984)", async () => {
    let resolveRfq: (value: unknown) => void = () => undefined;
    const deferred = new Promise((resolve) => {
      resolveRfq = resolve;
    });
    h.rfqFiler.mockReturnValue(deferred);
    stubSubmit(200, NON_EQUIPMENT_PROJECT);
    const { onSubmitted, onSent } = renderSection();

    clickSubmit();

    expect(await screen.findByText(FILING_TEXT)).toBeInTheDocument();
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith(NON_EQUIPMENT_PROJECT);
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(onSent.mock.invocationCallOrder[0]).toBeLessThan(
      h.rfqFiler.mock.invocationCallOrder[0],
    );

    resolveRfq({ kind: "filed", docRegisterId: "dr_1" });

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(onSubmitted).toHaveBeenCalledWith(NON_EQUIPMENT_PROJECT);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent.mock.invocationCallOrder[0]).toBeLessThan(
      onSubmitted.mock.invocationCallOrder[0],
    );
  });

  it("13: a submit non-2xx calls neither onSent nor a filer (EBATT-984)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { success: false, error: { message: "This quote has already been submitted." } },
          409,
        ),
      ),
    );
    const { onSubmitted, onSent } = renderSection();

    clickSubmit();

    expect(await screen.findByText("This quote has already been submitted.")).toBeInTheDocument();
    expect(onSent).not.toHaveBeenCalled();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(h.rfqFiler).not.toHaveBeenCalled();
    expect(h.filer).not.toHaveBeenCalled();
  });

  it("14: the no-document path calls onSubmitted and never onSent (EBATT-984)", async () => {
    stubSubmit(200, NON_EQUIPMENT);
    const { onSubmitted, onSent } = renderSection();

    clickSubmit();

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(onSubmitted).toHaveBeenCalledWith(NON_EQUIPMENT);
    expect(onSent).not.toHaveBeenCalled();
  });

  it("4: EQUIPMENT_RACK_SOURCE equals the contract constant and nothing static is imported", () => {
    const text = readFileSync(
      join(process.cwd(), "src/components/quotes/QuoteSubmitSection.tsx"),
      "utf8",
    );
    const match = /const EQUIPMENT_RACK_SOURCE = "([^"]+)";/.exec(text);

    expect(match).not.toBeNull();
    expect(match?.[1]).toBe(EQUIPMENT_SOURCE_TYPE);
    expect(text).not.toContain('from "./fileEquipmentSchedule"');
    expect(text).not.toContain('from "./fileRfqDocument"');
    expect(text).not.toContain('from "@/lib/quotes/equipment-rfq"');
    expect(text).not.toContain('from "@react-pdf/renderer"');
  });
});
