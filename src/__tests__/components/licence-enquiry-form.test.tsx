// @vitest-environment jsdom
/**
 * LicenceEnquiryForm (EBATT-579 Sprint 2, SPEC §5 F1-F8). Strings are hand-copied literals, so a
 * drift in the component fails here. fetch is stubbed; no timers, no random data.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { ENQUIRY_ENDPOINT, LicenceEnquiryForm } from "@/components/commercial-licence/LicenceEnquiryForm";

const LABELS = ["Name", "Company", "Email", "What do you want to run, and who will use it?"];
const PADDED = ["  Ada  ", " Acme Ltd ", " ada@example.com ", "  A dealer configurator.  "];
// An email input's value sanitisation strips surrounding whitespace (HTML spec), so it keeps "ada@…".
const KEPT = [PADDED[0], PADDED[1], "ada@example.com", PADDED[3]];
const TRIMMED = {
  name: "Ada", company: "Acme Ltd", email: "ada@example.com", message: "A dealer configurator.",
};
const CONFIRMATION =
  "Thank you. You will get a written answer with a price, a term and the boundaries of the grant.";
const GENERIC = "Something went wrong. Please try again.";

const stubFetch = (impl: () => Promise<unknown>): ReturnType<typeof vi.fn> => {
  const fn = vi.fn(impl);
  vi.stubGlobal("fetch", fn);
  return fn;
};
/** Anchored, regex-escaped matcher, so toHaveTextContent asserts the whole string. */
const exact = (text: string): RegExp => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
const respond = (status: number) => (): Promise<Response> =>
  Promise.resolve(new Response("{}", { status }));

async function fillAndSubmit(): Promise<void> {
  const user = userEvent.setup();
  for (const [i, label] of LABELS.entries()) await user.type(screen.getByLabelText(label), PADDED[i]);
  await user.click(screen.getByRole("button", { name: "Send Message" }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LicenceEnquiryForm", () => {
  it("F1 should render the four labelled required controls, an email input and Send Message", () => {
    render(<LicenceEnquiryForm />);
    for (const label of LABELS) expect(screen.getByLabelText(label)).toBeRequired();
    expect(screen.getByLabelText("Email")).toHaveAttribute("type", "email");
    expect(screen.getByRole("button")).toHaveTextContent(exact("Send Message"));
  });

  it("F2 should POST the trimmed values as JSON to ENQUIRY_ENDPOINT once", async () => {
    const fetchMock = stubFetch(respond(200));
    render(<LicenceEnquiryForm />);
    await fillAndSubmit();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(ENQUIRY_ENDPOINT);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual(TRIMMED);
  });

  it("F3 should replace the form with the confirmation on a 200", async () => {
    stubFetch(respond(200));
    const { container } = render(<LicenceEnquiryForm />);
    await fillAndSubmit();
    expect(await screen.findByRole("status")).toHaveTextContent(exact(CONFIRMATION));
    expect(container.querySelector("form")).toBeNull();
  });

  it("F4 should show the rate-limit alert on a 429 and keep the typed values", async () => {
    stubFetch(respond(429));
    render(<LicenceEnquiryForm />);
    await fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(exact("Too many requests. Please try again later."));
    LABELS.forEach((label, i) => expect(screen.getByLabelText(label)).toHaveValue(KEPT[i]));
  });

  it.each([400, 502, 503])("F5 should show the generic alert on a %i", async (status) => {
    stubFetch(respond(status));
    render(<LicenceEnquiryForm />);
    await fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(exact(GENERIC));
  });

  it("F6 should show the network alert when fetch rejects", async () => {
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    render(<LicenceEnquiryForm />);
    await fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      exact("Network error. Please check your connection and try again."),
    );
  });

  it("F7 should disable the button as Sending... and ignore a second submit while pending", async () => {
    let release!: (r: Response) => void;
    const fetchMock = stubFetch(() => new Promise<Response>((r) => (release = r)));
    const { container } = render(<LicenceEnquiryForm />);
    await fillAndSubmit();
    const button = screen.getByRole("button");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent(exact("Sending..."));
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => release(new Response("{}", { status: 200 })));
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });

  it("F8 should point ENQUIRY_ENDPOINT at the Sprint 1 route file", () => {
    expect(existsSync(resolve(process.cwd(), "src/app" + ENQUIRY_ENDPOINT + "/route.ts"))).toBe(true);
  });
});
