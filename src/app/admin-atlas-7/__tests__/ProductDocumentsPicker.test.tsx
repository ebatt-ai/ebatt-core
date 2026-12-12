// @vitest-environment jsdom
/**
 * EBATT-318 Sprint 3 — ProductDocumentsPicker tests (plan §3a.5, all four cases):
 *   (a) renders one row per applicable cert + a datasheet row when hasProductDatasheet.
 *   (b) no datasheet row (+ the "no datasheet" hint) when hasProductDatasheet:false.
 *   (c) changing a row's mode <select> fires onChange with the updated DocChoice[].
 *   (d) an `error` on a DocChoice renders the error text.
 *
 * Presentational component — no fetch to mock; the parent owns the DocChoice[]
 * source of truth, so each case supplies `value` directly. Harness mirrors the
 * jsdom + @testing-library/react pattern from ProductCurationForm.test.tsx.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ProductDocumentsPicker, {
  type DocChoice,
} from "@/app/admin-atlas-7/ProductDocumentsPicker";

const CERTS = [
  {
    certificate_id: "c1",
    cert_type: "UL 9540",
    issuer: "UL Solutions",
    document_url: "https://example.com/c1.pdf",
  },
  {
    certificate_id: "c2",
    cert_type: "IEC 62619",
    issuer: "TUV",
    document_url: null,
  },
];

const CERT_CHOICES: DocChoice[] = [
  { ref: "c1", label: "UL 9540", documentType: "UL 9540", mode: "mirror" },
  { ref: "c2", label: "IEC 62619", documentType: "IEC 62619", mode: "mirror" },
];

const DATASHEET_CHOICE: DocChoice = {
  ref: "product_datasheet",
  label: "Product datasheet (source PDF)",
  documentType: "datasheet",
  mode: "mirror",
};

afterEach(() => {
  cleanup();
});

describe("ProductDocumentsPicker (EBATT-318 Sprint 3)", () => {
  it("renders one row per applicable cert plus a datasheet row when present", () => {
    render(
      <ProductDocumentsPicker
        certificates={CERTS}
        hasProductDatasheet
        value={[...CERT_CHOICES, DATASHEET_CHOICE]}
        onChange={vi.fn()}
      />,
    );

    // One labelled <select> per DocChoice = 3 rows (2 certs + datasheet).
    expect(screen.getByLabelText("UL 9540")).toBeInTheDocument();
    expect(screen.getByLabelText("IEC 62619")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Product datasheet (source PDF)"),
    ).toBeInTheDocument();
    // Cert issuer resolved from the certificates prop.
    expect(screen.getByText("UL Solutions")).toBeInTheDocument();
  });

  it("shows no datasheet row (and a hint) when hasProductDatasheet is false", () => {
    render(
      <ProductDocumentsPicker
        certificates={CERTS}
        hasProductDatasheet={false}
        value={CERT_CHOICES}
        onChange={vi.fn()}
      />,
    );

    expect(
      screen.queryByText("Product datasheet (source PDF)"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/no product datasheet on file/i),
    ).toBeInTheDocument();
  });

  it("fires onChange with the updated DocChoice[] when a mode changes", () => {
    const onChange = vi.fn();
    render(
      <ProductDocumentsPicker
        certificates={CERTS}
        hasProductDatasheet={false}
        value={CERT_CHOICES}
        onChange={onChange}
      />,
    );

    fireEvent.change(screen.getByLabelText("UL 9540"), {
      target: { value: "link_only" },
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([
      { ref: "c1", label: "UL 9540", documentType: "UL 9540", mode: "link_only" },
      { ref: "c2", label: "IEC 62619", documentType: "IEC 62619", mode: "mirror" },
    ]);
  });

  it("renders the error text for a DocChoice carrying an error", () => {
    render(
      <ProductDocumentsPicker
        certificates={CERTS}
        hasProductDatasheet={false}
        value={[{ ...CERT_CHOICES[0], error: "mirror failed: 404" }]}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("mirror failed: 404")).toBeInTheDocument();
  });
});
