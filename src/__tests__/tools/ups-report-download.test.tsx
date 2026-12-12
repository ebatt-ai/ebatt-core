// @vitest-environment jsdom
/**
 * EBATT-959 Sprint 2 cases 1–4 — the UPS report download control.
 *
 * The renderer and the document are mocked; the click-time dynamic imports
 * (`import("@react-pdf/renderer")`, `import("./UpsSizingPDFReport")`) resolve to
 * the same modules the alias mock intercepts (the shipped `ieee485-save-chip`
 * precedent). The anchor is captured with a `document.createElement` spy
 * installed only after render, so React's own element creation is untouched.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";
import type { UpsReportProduct } from "@/components/tools/UpsSizingPDFReport";

const pdfMock = vi.hoisted(() => vi.fn());
const documentProps = vi.hoisted(() => ({ value: null as null | Record<string, unknown> }));

vi.mock("@react-pdf/renderer", () => ({
  pdf: pdfMock,
}));

vi.mock("@/components/tools/UpsSizingPDFReport", async () => {
  const React = await import("react");
  return {
    UpsSizingReport: (props: Record<string, unknown>) =>
      React.createElement(React.Fragment, null, `report ${String(props.generatedAt)}`),
  };
});

import { UpsReportDownload, upsReportFileName } from "@/components/tools/UpsReportDownload";

const PROVISIONAL =
  "provisional: end-of-life power estimated from the beginning-of-life table and the end-of-life fraction";

const RESULT: UpsSizingResult = {
  methodVersion: "UPS-1",
  duty: { loadKw: 6, durationMinutes: 120, endVoltageV: 46 },
  modules: 4,
  tableEntry: {
    durationMinutes: 120,
    endVoltageV: 46,
    valueW: 2400,
    temperatureC: 25,
    lifeBasis: "BOL",
  },
  modulePowerAtEndOfLifeW: 1920,
  factors: {
    designMargin: { value: 1.1, source: "default" },
    endOfLifeFraction: { value: 0.8, source: "default" },
  },
  temperatureBasis: {
    designTemperatureC: 25,
    tableTemperatureC: 25,
    dischargeWindowMinC: -10,
    dischargeWindowMaxC: 55,
    windowCheck: "ok",
  },
  provisional: PROVISIONAL,
};

const PRODUCT: UpsReportProduct = {
  manufacturer_name: "RA959 Labs",
  model_name: "RA959-LFP-230",
  nominal_voltage: 51.2,
  nominal_capacity_ah: 230,
  cells_in_series: 16,
};

const PDF_BLOB = new Blob(["%PDF-1.7 fake"], { type: "application/pdf" });

let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;

beforeEach(() => {
  documentProps.value = null;
  pdfMock.mockReset();
  pdfMock.mockImplementation((element: unknown) => {
    documentProps.value = (element as { props?: Record<string, unknown> }).props ?? null;
    return { toBlob: () => Promise.resolve(PDF_BLOB) };
  });
  createObjectURL = vi.fn(() => "blob:ra959");
  revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UpsReportDownload — EBATT-959 Sprint 2", () => {
  it("case 1: stamps the file name in the printer's zone", () => {
    expect(upsReportFileName(Date.UTC(2026, 11, 8, 22, 30), "Pacific/Auckland")).toBe(
      "ups-sizing-report-2026-12-09-Pacific-Auckland.pdf",
    );
  });

  it("case 2: renders one enabled download button and no alert", () => {
    render(<UpsReportDownload result={RESULT} product={PRODUCT} />);

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toBeEnabled();
    expect(buttons[0]).toHaveTextContent("Download UPS report");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("case 3: click renders the document, creates a blob URL and clicks a stamped anchor", async () => {
    const anchor = {
      href: "",
      download: "",
      click: vi.fn(),
    } as unknown as HTMLAnchorElement;
    const realCreateElement = document.createElement.bind(document);

    render(<UpsReportDownload result={RESULT} product={PRODUCT} />);

    const spy = vi
      .spyOn(document, "createElement")
      .mockImplementation(((tagName: string) =>
        tagName === "a" ? anchor : realCreateElement(tagName)) as unknown as typeof document.createElement);

    fireEvent.click(screen.getByRole("button", { name: "Download UPS report" }));

    // The handler awaits two dynamic imports before calling pdf().
    await waitFor(() => expect(pdfMock).toHaveBeenCalledTimes(1));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.download).toMatch(
      /^ups-sizing-report-\d{4}-\d{2}-\d{2}-[A-Za-z0-9._+-]+\.pdf$/,
    );
    expect(anchor.href).toBe("blob:ra959");
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:ra959");

    expect(documentProps.value).not.toBeNull();
    expect(documentProps.value?.result).toBe(RESULT);
    expect(documentProps.value?.product).toBe(PRODUCT);
    expect(typeof documentProps.value?.generatedAt).toBe("number");

    spy.mockRestore();
  });

  it("case 4: a generation failure shows the fixed alert and re-enables the button", async () => {
    pdfMock.mockImplementation(() => {
      throw new Error("render failed");
    });

    render(<UpsReportDownload result={RESULT} product={PRODUCT} />);
    fireEvent.click(screen.getByRole("button", { name: "Download UPS report" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not generate the UPS report. Try again.");
    const button = screen.getByRole("button", { name: "Download UPS report" });
    expect(button).toBeEnabled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
