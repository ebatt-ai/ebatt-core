// @vitest-environment jsdom
/**
 * EBATT-744 Sprint 4: the auth forms keep their field error on zod 4.6.6 by reading
 * `error.issues` (zod 4's ZodError has no `errors`). On zod 3 both names return the
 * same array, so these cases are regression pins on the installed version; their
 * detecting proof is the zod 4.6.6 scratch run (spec gate step 6).
 *
 * The forms validate on change (LoginClient.tsx:191-194, SignupClient's onChange
 * handlers), so a change event is what shows the message; there is no onBlur.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const nav = vi.hoisted(() => {
  const state = {
    push: vi.fn(),
    // The components depend on `[searchParams]`; a fresh URLSearchParams per render
    // would change the dep's identity each pass and spin the effect forever, so cache
    // one instance (same rule as src/__tests__/auth/auth-return-to.test.tsx:21-24).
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

import LoginClient from "@/app/auth/login/LoginClient";
import SignupClient from "@/app/auth/signup/SignupClient";

interface FormElements {
  email: HTMLInputElement;
  first_name: HTMLInputElement;
  last_name: HTMLInputElement;
  consent: HTMLInputElement;
  form: HTMLFormElement;
}

/** Reach the fields by id: the labels ("Email Address *", the consent sentence) are not unique by /email/i. */
function elements(container: HTMLElement): FormElements {
  const email = container.querySelector("#email") as HTMLInputElement;
  const first_name = container.querySelector("#first_name") as HTMLInputElement;
  const last_name = container.querySelector("#last_name") as HTMLInputElement;
  const consent = container.querySelector("#consent") as HTMLInputElement;
  return {
    email,
    first_name,
    last_name,
    consent,
    form: email.closest("form") as HTMLFormElement,
  };
}

beforeEach(() => {
  nav.push.mockClear();
  nav.cached = null;
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("auth forms report zod field errors (EBATT-744)", () => {
  it("login shows the email format message on change and on submit, and sends nothing", async () => {
    const { container } = render(<LoginClient />);
    const { email, form } = elements(container);

    fireEvent.change(email, { target: { value: "not-an-email" } });
    expect(await screen.findByText("Invalid email format")).toBeInTheDocument();

    fireEvent.submit(form);
    expect(screen.getAllByText("Invalid email format")).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("signup shows First name required on submit with an empty first name, and sends nothing", async () => {
    const { container } = render(<SignupClient />);
    const { email, first_name, last_name, consent, form } =
      elements(container);

    fireEvent.change(email, { target: { value: "probe@e2e.invalid" } });
    fireEvent.change(last_name, { target: { value: "Zod" } });
    fireEvent.click(consent);
    expect(first_name.value).toBe("");

    fireEvent.submit(form);
    expect(await screen.findByText("First name required")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("signup shows the email format message on change", async () => {
    const { container } = render(<SignupClient />);
    const { email } = elements(container);

    fireEvent.change(email, { target: { value: "not-an-email" } });
    expect(await screen.findByText("Invalid email format")).toBeInTheDocument();
  });
});
