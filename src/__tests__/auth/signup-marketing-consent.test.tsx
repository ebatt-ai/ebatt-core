// @vitest-environment jsdom
/**
 * EBATT-BUGFIX-2687: sign-up records marketing consent the person never gave.
 *
 * The required service-notification box must no longer count as marketing consent;
 * a separate, optional, unticked box does. These cases pin the schema field (optional,
 * boolean-only, `consent` still required) and the component (unticked on first render,
 * exact label, state reaches the POST body without blocking submission).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const nav = vi.hoisted(() => {
  const state = {
    push: vi.fn(),
    // The component depends on `[searchParams]`; cache one URLSearchParams instance
    // so the effect's dependency identity is stable (same rule as
    // src/__tests__/auth/auth-form-zod-errors.test.tsx:15-28).
    cached: null as URLSearchParams | null,
    params(): URLSearchParams {
      if (state.cached === null) state.cached = new URLSearchParams("");
      return state.cached;
    },
  };
  return state;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => nav.params(),
}));

import { SignupSchema } from "@/lib/auth/types";
import { TERMS_VERSION } from "@/lib/legal/versions";
import SignupClient from "@/app/auth/signup/SignupClient";

const LABEL =
  "Send me occasional news about ebatt.ai (optional). You can unsubscribe at any time.";

const VALID = {
  email: "probe@example.com",
  first_name: "Probe",
  last_name: "Consent",
  consent: true,
  terms_accepted: true,
  terms_version: TERMS_VERSION,
};

/** Fill the required fields, tick the service-notification box and accept the terms. */
function fillRequired(container: HTMLElement): HTMLFormElement {
  const field = (id: string) =>
    container.querySelector(`#${id}`) as HTMLInputElement;
  fireEvent.change(field("email"), { target: { value: VALID.email } });
  fireEvent.change(field("first_name"), { target: { value: VALID.first_name } });
  fireEvent.change(field("last_name"), { target: { value: VALID.last_name } });
  fireEvent.click(field("consent"));
  fireEvent.click(field("terms_accepted"));
  return field("email").closest("form") as HTMLFormElement;
}

/** The parsed JSON body of the single fetch call the form made. */
function postedBody(): Record<string, unknown> {
  const fetchMock = vi.mocked(fetch);
  const init = fetchMock.mock.calls[0][1] as RequestInit;
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

describe("SignupSchema marketing_consent (EBATT-BUGFIX-2687)", () => {
  it("accepts an omitted marketing_consent and leaves it undefined", () => {
    const result = SignupSchema.parse(VALID);
    expect(result.marketing_consent).toBeUndefined();
  });

  it("accepts marketing_consent: true", () => {
    const result = SignupSchema.parse({ ...VALID, marketing_consent: true });
    expect(result.marketing_consent).toBe(true);
  });

  it("refuses a non-boolean marketing_consent", () => {
    expect(() =>
      SignupSchema.parse({ ...VALID, marketing_consent: "yes" }),
    ).toThrow();
  });

  it("still requires the service-notification consent", () => {
    expect(() => SignupSchema.parse({ ...VALID, consent: false })).toThrow();
  });
});

describe("SignupClient marketing box (EBATT-BUGFIX-2687)", () => {
  beforeEach(() => {
    nav.push.mockClear();
    nav.cached = null;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        json: async () => ({ success: false, error: "probe" }),
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders the optional box unticked with the exact label", () => {
    const { container } = render(<SignupClient />);
    const box = container.querySelector(
      "#marketing_consent",
    ) as HTMLInputElement;

    expect(box).toBeInTheDocument();
    expect(box.checked).toBe(false);
    expect(screen.getByText(LABEL)).toBeInTheDocument();
  });

  it("submits with marketing_consent: false when the box is left unticked", async () => {
    const { container } = render(<SignupClient />);
    fireEvent.submit(fillRequired(container));

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    expect(postedBody()).toMatchObject({
      consent: true,
      marketing_consent: false,
    });
  });

  it("submits with marketing_consent: true after the box is ticked", async () => {
    const { container } = render(<SignupClient />);
    const form = fillRequired(container);
    fireEvent.click(container.querySelector("#marketing_consent") as HTMLElement);
    fireEvent.submit(form);

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    expect(postedBody()).toMatchObject({
      consent: true,
      marketing_consent: true,
    });
  });
});
