// @vitest-environment jsdom
/**
 * ManufacturerResponseForm attachments (EBATT-334 Sprint 3).
 *
 * Verifies the vendor response form's supporting-document flow: the picker
 * renders the curated categories; a queued attachment fires exactly one
 * `/documents` POST (multipart FormData with file + docCategory) AFTER the
 * money-path `/respond` POST; and a failed upload is NON-FATAL — the response
 * still succeeds and the failed file surfaces as a per-file warning.
 *
 * fetch is stubbed per test (jsdom env). Mirrors the multipart-FormData +
 * global.fetch conventions of TechnicalSchedulesPanel.test.tsx.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import ManufacturerResponseForm from "../components/manufacturer/ManufacturerResponseForm";
import { VENDOR_DOC_CATEGORIES } from "../components/manufacturer/VendorDocumentAttachments";
import type { ManufacturerRfqRow } from "../../generated/types";

const originalFetch = global.fetch;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Minimal RFQ row — the form only reads chemistry / capacity / voltage / quantity
// to pre-fill defaults; the rest is irrelevant to the attachment flow under test.
const RFQ = {
  chemistry: "VRLA",
  minCapacityAh: 200,
  systemVoltage: 48,
  quantity: 4,
} as unknown as ManufacturerRfqRow;

function addOnePdfAttachment(container: HTMLElement, filename: string, type: string): void {
  fireEvent.click(screen.getByRole("button", { name: /add document/i }));
  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["%PDF-1.4 test bytes"], filename, { type });
  fireEvent.change(fileInput, { target: { files: [file] } });
}

beforeEach(() => {
  global.fetch = vi.fn(async () =>
    jsonResponse({ success: true, result: {} }),
  ) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("ManufacturerResponseForm — supporting documents", () => {
  it("renders every vendor document category in the attachment picker", () => {
    render(<ManufacturerResponseForm rfqId="rfq-1" rfq={RFQ} onSubmitted={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /add document/i }));

    for (const category of VENDOR_DOC_CATEGORIES) {
      expect(
        screen.getByRole("option", { name: category.label }),
      ).toBeInTheDocument();
    }
    expect(VENDOR_DOC_CATEGORIES).toHaveLength(6);
  });

  it("fires exactly one /documents POST (FormData file + docCategory) AFTER /respond", async () => {
    const order: string[] = [];
    const fetchMock = vi.fn(async (url: unknown, _init?: RequestInit) => {
      order.push(String(url));
      return jsonResponse({ success: true, result: {} });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { container } = render(
      <ManufacturerResponseForm rfqId="rfq-1" rfq={RFQ} onSubmitted={vi.fn()} />,
    );

    addOnePdfAttachment(container, "datasheet.pdf", "application/pdf");
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith("/documents")),
      ).toBe(true);
    });

    const docCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).endsWith("/documents"),
    );
    expect(docCalls).toHaveLength(1);

    const [docUrl, docInit] = docCalls[0];
    expect(docUrl).toBe("/api/v1/manufacturer/rfqs/rfq-1/documents");
    expect((docInit as RequestInit).method).toBe("POST");
    const body = (docInit as RequestInit).body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect((body.get("file") as File).name).toBe("datasheet.pdf");
    expect(body.get("docCategory")).toBe("VENDOR_CALC_IEEE485");

    // Ordering: the money-path /respond POST fires strictly before /documents.
    const respondIdx = order.findIndex((u) => u.endsWith("/respond"));
    const documentsIdx = order.findIndex((u) => u.endsWith("/documents"));
    expect(respondIdx).toBeGreaterThanOrEqual(0);
    expect(documentsIdx).toBeGreaterThan(respondIdx);
  });

  it("keeps success and shows a per-file warning when an attachment upload fails", async () => {
    const fetchMock = vi.fn(async (url: unknown) => {
      if (String(url).endsWith("/documents")) {
        return jsonResponse(
          { success: false, error: { type: "validation_error", message: "Unsupported file type" } },
          415,
        );
      }
      return jsonResponse({ success: true, result: {} });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { container } = render(
      <ManufacturerResponseForm rfqId="rfq-1" rfq={RFQ} onSubmitted={vi.fn()} />,
    );

    addOnePdfAttachment(container, "drawing.dwg", "image/vnd.dwg");
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    // The response was accepted despite the failed attachment.
    await waitFor(() => {
      expect(screen.getByText(/Response Submitted/i)).toBeInTheDocument();
    });
    // The failed file is surfaced by name — not silently reported as attached.
    expect(screen.getByText(/drawing\.dwg/)).toBeInTheDocument();
  });

  it("renders a required Incoterm select (placeholder plus eleven terms) and a required two-letter Origin country input", () => {
    render(<ManufacturerResponseForm rfqId="rfq-1" rfq={RFQ} onSubmitted={vi.fn()} />);

    const incotermSelect = screen.getByLabelText(/Incoterm \*/) as HTMLSelectElement;
    expect(incotermSelect.tagName).toBe("SELECT");
    expect(incotermSelect).toBeRequired();
    expect(incotermSelect.value).toBe("");
    const optionValues = Array.from(incotermSelect.options).map((o) => o.value);
    expect(optionValues).toEqual([
      "",
      "EXW",
      "FCA",
      "CPT",
      "CIP",
      "DAP",
      "DPU",
      "DDP",
      "FAS",
      "FOB",
      "CFR",
      "CIF",
    ]);
    expect(incotermSelect.options[0].textContent).toBe("Select an Incoterm");

    const originInput = screen.getByLabelText(/Origin country/) as HTMLInputElement;
    expect(originInput.tagName).toBe("INPUT");
    expect(originInput).toBeRequired();
    expect(originInput).toHaveAttribute("minlength", "2");
    expect(originInput).toHaveAttribute("maxlength", "2");
    expect(originInput).toHaveAttribute("placeholder", "e.g. CN");
  });

  it("posts incoterm and originCountry in the /respond body", async () => {
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      jsonResponse({ success: true, result: {} }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { container } = render(
      <ManufacturerResponseForm rfqId="rfq-1" rfq={RFQ} onSubmitted={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText(/Incoterm \*/), { target: { value: "CIF" } });
    const originInput = screen.getByLabelText(/Origin country/) as HTMLInputElement;
    fireEvent.change(originInput, { target: { value: "cn" } });
    expect(originInput.value).toBe("CN");

    fireEvent.submit(container.querySelector("form") as HTMLFormElement);

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith("/respond")),
      ).toBe(true);
    });

    const respondCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/respond"));
    const body = JSON.parse((respondCall?.[1] as RequestInit).body as string);
    expect(body.incoterm).toBe("CIF");
    expect(body.originCountry).toBe("CN");
  });
});
