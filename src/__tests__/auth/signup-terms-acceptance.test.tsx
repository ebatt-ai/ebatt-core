// @vitest-environment jsdom
/**
 * EBATT-871 Sprint 1: a new account must accept the Terms of Service and Privacy Policy.
 *
 * Pins the schema (required `terms_accepted`, `terms_version` pinned to the single
 * TERMS_VERSION constant) and the component (required, unticked box; exact OD-L4
 * sentence with /terms and /privacy links; refusal without it; both fields reach the
 * POST body when ticked). Runs with the same Next mocks as the 2687 marketing-consent
 * suite so the component renders without a router.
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
    // Cache one URLSearchParams instance so the effect's dependency identity is
    // stable (same rule as src/__tests__/auth/auth-form-zod-errors.test.tsx).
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

const SENTENCE =
  "I use eBatt.ai for my business, and I agree to the Terms of Service and have read the Privacy Policy";
const TERMS_ERROR =
  "You must accept the Terms of Service and Privacy Policy";

const VALID = {
  email: "probe@example.com",
  first_name: "Probe",
  last_name: "Terms",
  consent: true,
  terms_accepted: true,
  terms_version: TERMS_VERSION,
};

function field(container: HTMLElement, id: string): HTMLInputElement {
  return container.querySelector(`#${id}`) as HTMLInputElement;
}

/** Fill every required field and tick the consent box; leaves the terms box as-is. */
function fillWithoutTerms(container: HTMLElement): HTMLFormElement {
  fireEvent.change(field(container, "email"), {
    target: { value: VALID.email },
  });
  fireEvent.change(field(container, "first_name"), {
    target: { value: VALID.first_name },
  });
  fireEvent.change(field(container, "last_name"), {
    target: { value: VALID.last_name },
  });
  fireEvent.click(field(container, "consent"));
  return field(container, "email").closest("form") as HTMLFormElement;
}

function postedBody(): Record<string, unknown> {
  const fetchMock = vi.mocked(fetch);
  const init = fetchMock.mock.calls[0][1] as RequestInit;
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

describe("SignupSchema terms acceptance (EBATT-871)", () => {
  it("accepts a body with terms_accepted true and the current TERMS_VERSION", () => {
    const result = SignupSchema.parse(VALID);
    expect(result.terms_accepted).toBe(true);
    expect(result.terms_version).toBe(TERMS_VERSION);
  });

  it("refuses a missing terms_accepted and names the field", () => {
    const { terms_accepted: _t, ...withoutTerms } = VALID;
    expect(() => SignupSchema.parse(withoutTerms)).toThrow();
    try {
      SignupSchema.parse(withoutTerms);
    } catch (error: any) {
      expect(error.issues[0].path).toEqual(["terms_accepted"]);
    }
  });

  it("refuses terms_accepted false with the custom message", () => {
    expect(() =>
      SignupSchema.parse({ ...VALID, terms_accepted: false }),
    ).toThrow(TERMS_ERROR);
  });

  it("refuses a stale terms_version and names the field", () => {
    try {
      SignupSchema.parse({ ...VALID, terms_version: "terms@0" });
      throw new Error("expected SignupSchema.parse to throw");
    } catch (error: any) {
      expect(error.issues[0].path).toEqual(["terms_version"]);
    }
  });
});

describe("SignupClient terms box (EBATT-871)", () => {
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

  it("renders the required box unticked with the exact sentence and both links", () => {
    const { container } = render(<SignupClient />);
    const box = field(container, "terms_accepted");

    expect(box).toBeInTheDocument();
    expect(box.checked).toBe(false);
    expect(box.type).toBe("checkbox");

    const label = container.querySelector(
      'label[for="terms_accepted"]',
    ) as HTMLLabelElement;
    expect(label.textContent?.replace(/\s+/g, " ").trim()).toBe(SENTENCE);

    const links = Array.from(label.querySelectorAll("a"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/terms",
      "/privacy",
    ]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toContain("noopener");
    }
  });

  it("sends nothing and shows the error when the box is unticked", async () => {
    const { container } = render(<SignupClient />);
    fireEvent.submit(fillWithoutTerms(container));

    await waitFor(() => expect(screen.getByText(TERMS_ERROR)).toBeInTheDocument());
    expect(fetch).not.toHaveBeenCalled();
  });

  it("posts terms_accepted true and the current version when the box is ticked", async () => {
    const { container } = render(<SignupClient />);
    const form = fillWithoutTerms(container);
    fireEvent.click(field(container, "terms_accepted"));
    fireEvent.submit(form);

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    expect(postedBody()).toMatchObject({
      consent: true,
      terms_accepted: true,
      terms_version: "terms@1",
    });
  });
});
