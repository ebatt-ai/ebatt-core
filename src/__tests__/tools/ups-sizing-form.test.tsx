// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { UpsSizingForm, productLabel } from "@/components/tools/UpsSizingForm";
import type { UpsEligibleProduct } from "@/lib/batteries/ups-eligible";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";

// EBATT-959 Sprint 2: the download-control click path has its own suite; here the
// control is a probe that records the props the result block hands it.
const downloadCapture = vi.hoisted(() => ({
  props: null as null | {
    result: { modules: number };
    product: { model_name: string };
  },
}));

vi.mock("@/components/tools/UpsReportDownload", async () => {
  const React = await import("react");
  return {
    UpsReportDownload: (props: {
      result: { modules: number };
      product: { model_name: string };
    }) => {
      downloadCapture.props = props;
      return React.createElement("div", { "data-testid": "ups-report-download" });
    },
  };
});

const PRODUCTS: UpsEligibleProduct[] = [
  {
    id: 950001,
    manufacturer_name: "RA950 Labs",
    model_name: "RA950-LFP-230",
    chemistry: "LiFePO4",
    nominal_voltage: 51.2,
    nominal_capacity_ah: 230,
    cells_in_series: 16,
  },
  {
    id: 950002,
    manufacturer_name: "RA950 Labs",
    model_name: "RA950-LFP-100",
    chemistry: "LiFePO4",
    nominal_voltage: 51.2,
    nominal_capacity_ah: 100,
    cells_in_series: null,
  },
];

const LIST_URL = "/api/v1/batteries/ups-eligible";
const CALC_URL = "/api/v1/calculate/ups";

const PROVISIONAL =
  "provisional: end-of-life power estimated from the beginning-of-life table and the end-of-life fraction";

const UPS_RESULT: UpsSizingResult = {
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

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

let originalFetch: typeof fetch | undefined;
let productListResponse: () => Response;
let sizingResponse: () => Response | Promise<Response>;
let fetchedUrls: string[];
let calcInits: Array<RequestInit | undefined>;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  fetchedUrls = [];
  calcInits = [];
  downloadCapture.props = null;
  productListResponse = () => jsonResponse({ success: true, result: { products: PRODUCTS } });
  sizingResponse = () => jsonResponse({ success: true, result: UPS_RESULT });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    fetchedUrls.push(url);
    if (url === LIST_URL) return productListResponse();
    if (url === CALC_URL) {
      calcInits.push(init);
      return sizingResponse();
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  if (originalFetch) {
    globalThis.fetch = originalFetch;
  }
  vi.restoreAllMocks();
});

describe("UpsSizingForm — product picker", () => {
  it("replaces the loading state with one option per product, labelled by productLabel", async () => {
    render(<UpsSizingForm />);

    expect(screen.getByText("Loading products…")).toBeInTheDocument();

    const options = (await screen.findAllByRole("option")).filter(
      (option) => option.getAttribute("value") !== "",
    );
    expect(options).toHaveLength(PRODUCTS.length);
    expect(fetchedUrls).toEqual([LIST_URL]);

    PRODUCTS.forEach((product, index) => {
      expect(options[index]).toHaveAttribute("value", String(product.id));
      expect(options[index].textContent).toBe(productLabel(product));
    });
    expect(options[1].textContent).toContain("cells not stated");
  });

  it("shows the empty-catalogue message and keeps submit disabled", async () => {
    productListResponse = () => jsonResponse({ success: true, result: { products: [] } });
    render(<UpsSizingForm />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No product with a stored constant-power table is available.");
    expect(screen.getByRole("button", { name: "Size UPS" })).toBeDisabled();
  });

  it("shows the failed-listing message when the GET is not ok", async () => {
    productListResponse = () => jsonResponse({ success: false }, false, 500);
    render(<UpsSizingForm />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the product list.");
  });

  it("starts empty with a one-product catalogue and enables submit once chosen", async () => {
    productListResponse = () =>
      jsonResponse({ success: true, result: { products: [PRODUCTS[0]] } });
    render(<UpsSizingForm />);

    await screen.findByRole("option", { name: productLabel(PRODUCTS[0]) });
    const select = screen.getByLabelText("Product");
    const submit = screen.getByRole("button", { name: "Size UPS" });
    expect(select).toHaveValue("");
    expect(submit).toBeDisabled();

    fireEvent.change(select, { target: { value: String(PRODUCTS[0].id) } });
    expect(submit).toBeEnabled();
  });

  it("starts disabled with the duty defaults and enables once a product is chosen", async () => {
    render(<UpsSizingForm />);

    await screen.findAllByRole("option");
    const select = screen.getByLabelText("Product");
    expect(screen.getByLabelText("Load (kW)")).toHaveValue(6);
    expect(screen.getByLabelText("Duration (minutes)")).toHaveValue(120);
    expect(screen.getByLabelText("End voltage (V)")).toHaveValue(46);
    expect(screen.getByLabelText("Design temperature (°C)")).toHaveValue(25);

    const submit = screen.getByRole("button", { name: "Size UPS" });
    expect(submit).toBeDisabled();

    fireEvent.change(select, { target: { value: String(PRODUCTS[0].id) } });
    expect(select).toHaveValue(String(PRODUCTS[0].id));
    expect(submit).toBeEnabled();
  });
});

async function chooseFirstProductAndSubmit(): Promise<void> {
  await screen.findByRole("option", { name: productLabel(PRODUCTS[0]) });
  fireEvent.change(screen.getByLabelText("Product"), {
    target: { value: String(PRODUCTS[0].id) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Size UPS" }));
}

describe("UpsSizingForm — submit", () => {
  it("posts the five numeric duty fields and renders the module count and provisional sentence", async () => {
    render(<UpsSizingForm />);
    await chooseFirstProductAndSubmit();

    const result = await screen.findByTestId("ups-result");
    expect(result).toHaveTextContent("4 modules");
    expect(result).toHaveTextContent(PROVISIONAL);

    expect(fetchedUrls.filter((url) => url === CALC_URL)).toHaveLength(1);
    const init = calcInits[0];
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      batteryId: 950001,
      loadKw: 6,
      durationMinutes: 120,
      endVoltageV: 46,
      temperature: 25,
    });
  });

  it("sends the optional factors only when entered and mounts the basis panel", async () => {
    render(<UpsSizingForm />);
    await screen.findByRole("option", { name: productLabel(PRODUCTS[0]) });
    fireEvent.change(screen.getByLabelText("Product"), {
      target: { value: String(PRODUCTS[0].id) },
    });
    fireEvent.change(screen.getByLabelText("Design margin (optional)"), {
      target: { value: "1.15" },
    });
    fireEvent.change(screen.getByLabelText("End-of-life fraction (optional)"), {
      target: { value: "0.9" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Size UPS" }));

    const result = await screen.findByTestId("ups-result");
    expect(within(result).getByTestId("ups-result-panel")).toBeInTheDocument();

    const init = calcInits[0];
    expect(JSON.parse(String(init?.body))).toEqual({
      batteryId: 950001,
      loadKw: 6,
      durationMinutes: 120,
      endVoltageV: 46,
      temperature: 25,
      designMargin: 1.15,
      endOfLifeFraction: 0.9,
    });
  });

  it("shows the API's 400 message verbatim and keeps the form filled", async () => {
    sizingResponse = () =>
      jsonResponse({ success: false, error: { message: "no rating below 2 h" } }, false, 400);
    render(<UpsSizingForm />);
    await chooseFirstProductAndSubmit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("no rating below 2 h");
    expect(screen.getByLabelText("Duration (minutes)")).toHaveValue(120);
    expect(screen.queryByTestId("ups-result")).toBeNull();
    expect(screen.queryByTestId("ups-report-download")).toBeNull();
    expect(downloadCapture.props).toBeNull();
  });

  it("shows the 429 quota message verbatim", async () => {
    const message =
      "Free calculator limit reached (3 calculations). Sign up to continue.";
    sizingResponse = () => jsonResponse({ success: false, error: { message } }, false, 429);
    render(<UpsSizingForm />);
    await chooseFirstProductAndSubmit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message, { normalizeWhitespace: false });
  });

  it("disables the submit and shows Sizing… while a request is in flight", async () => {
    let resolveSizing: ((response: Response) => void) | undefined;
    sizingResponse = () =>
      new Promise<Response>((resolve) => {
        resolveSizing = resolve;
      });
    render(<UpsSizingForm />);
    await chooseFirstProductAndSubmit();

    const pendingButton = await screen.findByRole("button", { name: "Sizing…" });
    expect(pendingButton).toBeDisabled();

    resolveSizing?.(jsonResponse({ success: true, result: UPS_RESULT }));
    expect(await screen.findByTestId("ups-result")).toHaveTextContent("4 modules");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Size UPS" })).toBeEnabled(),
    );
  });
});

describe("UpsSizingForm — report download mount — EBATT-959 Sprint 2", () => {
  it("case 5: a successful sizing mounts the control with the result and the chosen product", async () => {
    render(<UpsSizingForm />);
    await chooseFirstProductAndSubmit();

    const result = await screen.findByTestId("ups-result");
    expect(within(result).getByTestId("ups-report-download")).toBeInTheDocument();
    expect(downloadCapture.props?.product.model_name).toBe("RA950-LFP-230");
    expect(downloadCapture.props?.result.modules).toBe(4);
  });

  it("case 6: changing the picker after a sizing does not relabel the report snapshot", async () => {
    render(<UpsSizingForm />);
    await chooseFirstProductAndSubmit();
    await screen.findByTestId("ups-report-download");

    fireEvent.change(screen.getByLabelText("Product"), {
      target: { value: String(PRODUCTS[1].id) },
    });

    expect(downloadCapture.props?.product.model_name).toBe("RA950-LFP-230");
    expect(downloadCapture.props?.product.model_name).not.toBe("RA950-LFP-100");
  });
});
