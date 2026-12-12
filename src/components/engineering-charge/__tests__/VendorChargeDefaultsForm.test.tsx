// @vitest-environment jsdom
/**
 * EBATT-901 Sprint 6 — VendorChargeDefaultsForm (plan §C.4, cases 1–4).
 *
 * Only `fetch` and `useAuthCheck` are stubbed; the real copy constants, `PRICE_CURRENCIES` and
 * `parseMajorToMinor` run. The stub routes the defaults GET and PUT by method. Case 3 pins the
 * A5 vectors; case 4's 403 body carries `CHARGE_ERRORS.role`, or the form's fallback would show
 * X-3 and the assertion would fail for the wrong reason.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import VendorChargeDefaultsForm from "@/components/engineering-charge/VendorChargeDefaultsForm";
import { CHARGE_ERRORS, VENDOR_COPY } from "@/lib/engineering-charge/copy";
import type { ChargeDefaultsView } from "@/lib/engineering-charge/defaults";

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u-vendor", email: "vendor@e2e.invalid", role: "manufacturer" },
    isAuthenticated: true,
  }),
}));

const SITE = { id: "site-1", displayName: "RA EC 902" };
const DEFAULTS: ChargeDefaultsView = {
  siteId: SITE.id,
  amountMinor: 432100,
  currency: "AUD",
  vendorTerms: "  RA terms  ",
  updatedAt: "2026-12-05T00:00:00.000Z",
};

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

interface Stubs {
  get?: () => Response;
  put?: () => Response;
}

function stubFetch(stubs: Stubs = {}): { calls: Call[] } {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url !== "/api/v1/engineering-charges/defaults") {
      return jsonResponse({ success: false, error: { message: "Unexpected request" } }, false, 404);
    }
    if (method === "PUT") {
      return stubs.put ? stubs.put() : jsonResponse({ success: false }, false, 500);
    }
    return stubs.get ? stubs.get() : jsonResponse({ success: true, result: { site: SITE, defaults: DEFAULTS } });
  }));
  return { calls };
}

const savedDefaults = (amountMinor: number): ChargeDefaultsView => ({
  ...DEFAULTS,
  amountMinor,
  currency: "AUD",
  vendorTerms: "Updated terms",
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("VendorChargeDefaultsForm", () => {
  it("GETs the site default and renders V-14, V-15 and the pre-filled fields (case 1)", async () => {
    const { calls } = stubFetch();
    render(<VendorChargeDefaultsForm />);

    expect(await screen.findByRole("heading", {
      name: VENDOR_COPY.defaultsHeading(SITE.displayName),
    })).toBeInTheDocument();
    expect(screen.getByText(VENDOR_COPY.defaultsHelp)).toBeInTheDocument();
    expect(screen.getByLabelText(VENDOR_COPY.chargeLabel)).toHaveValue("4321.00");
    expect(screen.getByLabelText(VENDOR_COPY.currencyLabel)).toHaveValue("AUD");
    expect(screen.getByLabelText(VENDOR_COPY.termsLabel)).toHaveValue("  RA terms  ");
    expect(calls.some((call) => call.method === "GET"
      && call.url === "/api/v1/engineering-charges/defaults")).toBe(true);
  });

  it("PUTs the trimmed payload and replaces the fields with the returned defaults (case 2)", async () => {
    const { calls } = stubFetch({
      put: () => jsonResponse({ success: true, result: { defaults: savedDefaults(1205) } }),
    });
    render(<VendorChargeDefaultsForm />);

    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      siteId: SITE.id,
      amountMinor: 432100,
      currency: "AUD",
      terms: "RA terms",
    });
    await waitFor(() => expect(screen.getByLabelText(VENDOR_COPY.chargeLabel)).toHaveValue("12.05"));
    expect(screen.getByLabelText(VENDOR_COPY.termsLabel)).toHaveValue("Updated terms");
  });

  it("A5: a blank amount with a currency, an amount with no currency and a non-parseable amount each show X-5 and send nothing (case 3)", async () => {
    const { calls } = stubFetch();
    render(<VendorChargeDefaultsForm />);

    const amount = await screen.findByLabelText(VENDOR_COPY.chargeLabel);
    const currency = screen.getByLabelText(VENDOR_COPY.currencyLabel);
    const save = screen.getByRole("button", { name: "Save" });

    fireEvent.change(amount, { target: { value: "" } });
    fireEvent.change(currency, { target: { value: "AUD" } });
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.body);

    fireEvent.change(amount, { target: { value: "12" } });
    fireEvent.change(currency, { target: { value: "" } });
    fireEvent.click(save);
    expect(screen.getByRole("alert")).toHaveTextContent(CHARGE_ERRORS.body);

    fireEvent.change(amount, { target: { value: "1e3" } });
    fireEvent.change(currency, { target: { value: "AUD" } });
    fireEvent.click(save);
    expect(screen.getByRole("alert")).toHaveTextContent(CHARGE_ERRORS.body);

    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("a 404 GET renders X-1 (case 4)", async () => {
    stubFetch({ get: () => jsonResponse({ success: false }, false, 404) });
    render(<VendorChargeDefaultsForm />);

    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.notFound);
    expect(screen.queryByLabelText(VENDOR_COPY.chargeLabel)).toBeNull();
  });

  it("a 403 PUT carrying X-2 renders X-2 (case 4)", async () => {
    stubFetch({
      put: () => jsonResponse({ success: false, error: { message: CHARGE_ERRORS.role } }, false, 403),
    });
    render(<VendorChargeDefaultsForm />);

    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CHARGE_ERRORS.role);
  });
});
