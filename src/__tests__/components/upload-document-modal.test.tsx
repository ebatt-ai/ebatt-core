// @vitest-environment jsdom
/**
 * BUG-FIX-195 — UploadDocumentModal must default to and only emit V2 docType
 * values. The legacy 'OTHER' value (and the rest of the 13-item legacy enum)
 * was rejected by the doc_register.doc_type CHECK constraint added in
 * migration 0030, causing POST /api/v1/doc-register to 500.
 * EBATT-539: T4 (E1 types offered), T5 (every offered type accepted by createDocSchema).
 */
import {
  describe,
  it,
  expect,
  afterEach,
  vi,
} from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import UploadDocumentModal from "@/components/documents/UploadDocumentModal";
import { DOC_TYPES_V2 } from "@/lib/doc-register/types";
import { createDocSchema } from "@/lib/doc-register/schemas";

// EBATT-539: SPECIFICATION was promoted to DOC_TYPES_V2 and is offered.
const LEGACY_DOC_TYPES = [
  "CALCULATION",
  "RFQ",
  "QUOTATION",
  "EVALUATION",
  "TEST_CERTIFICATE",
  "COMPLIANCE",
  "DRAWING",
  "DATASHEET",
  "INSTALLATION",
  "MAINTENANCE",
  "SHIPPING",
  "OTHER",
] as const;

function getDocTypeSelect(): HTMLSelectElement {
  // The modal renders two <select>s (docType + changeCategory). The docType
  // select is the one whose options match the V2 enum.
  const selects = screen.getAllByRole("combobox") as HTMLSelectElement[];
  const docTypeSelect = selects.find((s) =>
    Array.from(s.options).some((o) =>
      (DOC_TYPES_V2 as readonly string[]).includes(o.value),
    ),
  );
  if (!docTypeSelect) {
    throw new Error("docType <select> not found");
  }
  return docTypeSelect;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UploadDocumentModal (BUG-FIX-195)", () => {
  // T1 — defaults to a V2 docType.
  it("defaults the docType select to a V2 enum value", () => {
    render(
      <UploadDocumentModal
        projectId="p1"
        onClose={() => {}}
        onSuccess={() => {}}
      />,
    );
    const select = getDocTypeSelect();
    expect((DOC_TYPES_V2 as readonly string[]).includes(select.value)).toBe(
      true,
    );
    expect(LEGACY_DOC_TYPES as readonly string[]).not.toContain(select.value);
  });

  // T2 — only V2 values appear as options.
  it("renders only DOC_TYPES_V2 values as options, with no legacy values", () => {
    render(
      <UploadDocumentModal
        projectId="p1"
        onClose={() => {}}
        onSuccess={() => {}}
      />,
    );
    const select = getDocTypeSelect();
    const optionValues = Array.from(select.options).map((o) => o.value);

    expect(optionValues.length).toBeGreaterThan(0);
    for (const v of optionValues) {
      expect((DOC_TYPES_V2 as readonly string[]).includes(v)).toBe(true);
    }
    for (const legacy of LEGACY_DOC_TYPES) {
      expect(optionValues).not.toContain(legacy);
    }
  });

  // T3 — submitted body uses a V2 docType.
  it("sends a V2 docType value in the POST /api/v1/doc-register body", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        result: { document: { id: "doc-1" } },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(
      <UploadDocumentModal
        projectId="p1"
        onClose={() => {}}
        onSuccess={() => {}}
      />,
    );

    const titleInput = screen.getByPlaceholderText(
      /Battery Sizing Calculation/i,
    ) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Sizing report" } });

    const fileInput = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const tinyPdf = new File(["%PDF-1.4"], "tiny.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(fileInput, { target: { files: [tinyPdf] } });

    const form = container.querySelector("form") as HTMLFormElement;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall[0]).toBe("/api/v1/doc-register");
    const init = firstCall[1] as RequestInit;
    expect(init.method).toBe("POST");
    const parsedBody = JSON.parse(init.body as string) as {
      docType: string;
    };
    expect(
      (DOC_TYPES_V2 as readonly string[]).includes(parsedBody.docType),
    ).toBe(true);
    expect(LEGACY_DOC_TYPES as readonly string[]).not.toContain(
      parsedBody.docType,
    );
  });

  // T4 — EBATT-539 (D3): the E1 document types are offered.
  it("offers SPECIFICATION and CUSTOMER_REQUIREMENTS as docType options", () => {
    render(
      <UploadDocumentModal
        projectId="p1"
        onClose={() => {}}
        onSuccess={() => {}}
      />,
    );
    const optionValues = Array.from(getDocTypeSelect().options).map(
      (o) => o.value,
    );
    expect(optionValues).toContain("SPECIFICATION");
    expect(optionValues).toContain("CUSTOMER_REQUIREMENTS");
  });

  // T5 — EBATT-539 (D-12): POST /api/v1/doc-register accepts every docType the
  // modal offers (the hand-kept enum used to reject 12 of them).
  it("offers only docTypes that POST /api/v1/doc-register accepts", () => {
    render(
      <UploadDocumentModal
        projectId="p1"
        onClose={() => {}}
        onSuccess={() => {}}
      />,
    );
    const offered = Array.from(getDocTypeSelect().options).map((o) => o.value);
    expect(offered.length).toBe(DOC_TYPES_V2.length);
    const rejected = offered.filter(
      (docType) =>
        !createDocSchema.safeParse({ projectId: "p1", title: "t", docType })
          .success,
    );
    expect(rejected).toEqual([]);
  });
});
