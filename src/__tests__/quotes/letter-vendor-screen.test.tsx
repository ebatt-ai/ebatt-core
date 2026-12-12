// @vitest-environment jsdom
/**
 * EBATT-874 Sprint 5 — `/quotes/[id]/letter/vendor` and `VendorLetterClient`.
 *
 * Page cases inspect the element the server component returns without rendering it (the P04
 * pattern). Client cases render the real component and stub `fetch` by URL: before agreement only
 * clause 7, the letter date, the buyer company and the name/title/tick gate; after a successful
 * agreement the stored body and the released contact details; a lapsed letter shows only its
 * sentence; 401 shows a sign-in link and no clause text; 404 shows only "not available".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const shell = vi.hoisted(() => ({ mock: false }));

vi.mock("@/components/quotes/VendorLetterClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/quotes/VendorLetterClient")>();
  return {
    default: (props: { quoteId: string }) =>
      shell.mock
        ? React.createElement("div", {
            "data-testid": "vendor-client-shell",
            "data-quote-id": props.quoteId,
          })
        : React.createElement(actual.default, props),
  };
});

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import VendorLetterPage, { dynamic, metadata } from "@/app/quotes/[id]/letter/vendor/page";
import VendorLetterClient from "@/components/quotes/VendorLetterClient";

const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];
const QUOTE_ID = "q_11111111-1111-1111-1111-111111111111";
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";

const PRE_AGREEMENT = {
  agreementRequired: true,
  lapsed: false,
  clause7: "Each party keeps the other's non-public information confidential.",
  letterDate: "2026-12-03",
  buyerCompany: "Buyer Co",
  letter: null,
  released: null,
  agreement: null,
};

const RELEASED = {
  agreementRequired: false,
  lapsed: false,
  clause7: PRE_AGREEMENT.clause7,
  letterDate: "2026-12-03",
  buyerCompany: "Buyer Co",
  letter: {
    templateVersion: "loi@1",
    bodyText: "THE STORED LOI BODY",
    authorisedAt: "2026-12-03T10:00:00.000Z",
  },
  released: {
    name: "Ada Buyer",
    company: "Buyer Co",
    email: "buyer@example.test",
    address: "1 Example St",
    phone: "+61 400 000 000",
  },
  agreement: { name: "Sam Seller", title: "Director", agreedAt: "2026-12-04T09:00:00.000Z" },
};

const RELEASED_NO_ADDRESS = {
  ...RELEASED,
  released: { ...RELEASED.released, address: null, phone: null },
};

const LAPSED = {
  agreementRequired: false,
  lapsed: true,
  clause7: PRE_AGREEMENT.clause7,
  letterDate: "2026-11-01",
  buyerCompany: "Buyer Co",
  letter: null,
  released: null,
  agreement: null,
};

type ViewState = "pre" | "released" | "released-no-address" | "lapsed" | "unauthorised" | "missing";

const jsonResponse = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

let state: ViewState = "pre";
let agreeReply: { status: number; body: unknown } | null = null;
let calls: Call[] = [];

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
}

function installFetch(): void {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, method, body });

    if (url.endsWith("/letter/vendor/agree") && method === "POST") {
      if (agreeReply === null) {
        state = "released";
        return jsonResponse({ success: true, result: { agreed: true } });
      }
      return jsonResponse(agreeReply.body, agreeReply.status);
    }
    if (url.endsWith("/letter/vendor")) {
      if (state === "unauthorised") {
        return jsonResponse(
          { success: false, error: { type: "authentication_error", message: "Authentication required" } },
          401,
        );
      }
      if (state === "missing") {
        return jsonResponse({ success: false, error: { message: "Not found" } }, 404);
      }
      const view =
        state === "released"
          ? RELEASED
          : state === "released-no-address"
            ? RELEASED_NO_ADDRESS
            : state === "lapsed"
              ? LAPSED
              : PRE_AGREEMENT;
      return jsonResponse({ success: true, result: view });
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  vi.stubGlobal("fetch", mock);
}

const agreeCalls = (): Call[] =>
  calls.filter((call) => call.method === "POST" && call.url.endsWith("/letter/vendor/agree"));

beforeEach(() => {
  shell.mock = false;
  state = "pre";
  agreeReply = null;
  calls = [];
  installFetch();
});

afterEach(() => {
  cleanup();
  setSwitch(originalSwitch);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("/quotes/[id]/letter/vendor page", () => {
  it("answers 404 on the real notFound when the switch is off", async () => {
    shell.mock = true;
    setSwitch(undefined);

    await expect(
      VendorLetterPage({ params: Promise.resolve({ id: LEGACY_ID }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });

  it("passes the id to the client with noindex metadata when the switch is on", async () => {
    shell.mock = true;
    setSwitch("true");

    const element = await VendorLetterPage({ params: Promise.resolve({ id: LEGACY_ID }) });

    expect(element.type).toBe(VendorLetterClient);
    expect((element.props as { quoteId: string }).quoteId).toBe(LEGACY_ID);
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(dynamic).toBe("force-dynamic");
  });
});

describe("VendorLetterClient", () => {
  it("shows only a manufacturer sign-in link for a legacy 401", async () => {
    state = "unauthorised";
    render(<VendorLetterClient quoteId={LEGACY_ID} />);

    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", "/manufacturer/login");
    expect(screen.queryByTestId("clause-7")).toBeNull();
    expect(screen.queryByTestId("vendor-letter-body")).toBeNull();
  });

  it("shows the main-app sign-in link for a q_ 401", async () => {
    state = "unauthorised";
    render(<VendorLetterClient quoteId={QUOTE_ID} />);

    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", "/auth/login");
    expect(screen.queryByTestId("clause-7")).toBeNull();
  });

  it("shows only 'not available' on a 404", async () => {
    state = "missing";
    render(<VendorLetterClient quoteId={LEGACY_ID} />);

    expect(await screen.findByText("This letter is not available.")).toBeInTheDocument();
    expect(screen.queryByTestId("clause-7")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("renders clause 7 only before agreement and gates the button on name, title and tick", async () => {
    state = "pre";
    render(<VendorLetterClient quoteId={LEGACY_ID} />);

    const clause = await screen.findByTestId("clause-7");
    expect(clause).toHaveTextContent("non-public information confidential");
    expect(screen.getByText(/2026-12-03/)).toBeInTheDocument();
    expect(screen.getByText(/Buyer Co/)).toBeInTheDocument();
    expect(screen.queryByTestId("vendor-letter-body")).toBeNull();
    expect(screen.queryByTestId("released-details")).toBeNull();

    const button = screen.getByRole("button", { name: /Agree/ });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sam Seller" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Director" } });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button).toBeEnabled();
  });

  it("posts the typed agreement, then reloads the letter body and released details", async () => {
    state = "pre";
    render(<VendorLetterClient quoteId={LEGACY_ID} />);
    await screen.findByTestId("clause-7");

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sam Seller" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Director" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Agree/ }));

    await waitFor(() => expect(agreeCalls()).toHaveLength(1));
    expect(agreeCalls()[0].url).toBe(
      `/api/v1/quotes/${LEGACY_ID}/letter/vendor/agree`,
    );
    expect(agreeCalls()[0].body).toEqual({
      signatoryName: "Sam Seller",
      signatoryTitle: "Director",
      authorityConfirmed: true,
    });

    expect(await screen.findByTestId("vendor-letter-body")).toHaveTextContent(
      "THE STORED LOI BODY",
    );
    const released = screen.getByTestId("released-details");
    expect(released).toHaveTextContent("Ada Buyer");
    expect(released).toHaveTextContent("Buyer Co");
    expect(released).toHaveTextContent("buyer@example.test");
    expect(released).toHaveTextContent("1 Example St");
    expect(released).toHaveTextContent("+61 400 000 000");
    expect(screen.getByText(/Clause 7 agreed for the Supplier by Sam Seller/)).toBeInTheDocument();
  });

  it("never renders a null address or phone as text", async () => {
    state = "released-no-address";
    render(<VendorLetterClient quoteId={LEGACY_ID} />);

    const released = await screen.findByTestId("released-details");
    expect(released).toHaveTextContent("Ada Buyer");
    expect(released).toHaveTextContent("buyer@example.test");
    expect(released).not.toHaveTextContent("1 Example St");
    expect(released.textContent ?? "").not.toMatch(/null|undefined/);
  });

  it("shows only the lapsed sentence, with no body or inputs", async () => {
    state = "lapsed";
    render(<VendorLetterClient quoteId={LEGACY_ID} />);

    expect(
      await screen.findByText("This letter has lapsed; the supplier can no longer agree to clause 7."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("clause-7")).toBeNull();
    expect(screen.queryByTestId("vendor-letter-body")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the server's message when the agreement fails", async () => {
    state = "pre";
    agreeReply = {
      status: 400,
      body: { success: false, error: { message: "Confirm you agree to clause 7" } },
    };
    render(<VendorLetterClient quoteId={LEGACY_ID} />);
    await screen.findByTestId("clause-7");

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sam Seller" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Director" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Agree/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Confirm you agree to clause 7");
    expect(screen.queryByTestId("vendor-letter-body")).toBeNull();
  });
});
