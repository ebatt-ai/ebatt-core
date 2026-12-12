/**
 * EBATT-966 Sprint 2 — the private GitHub notice (SPEC §8.1 cases 17–21).
 * `fetch` is stubbed; the module's contract is the request it builds (no words, name or email),
 * the PAT gate before any request, and that every failure is returned rather than thrown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { openTestimonialNotice, testimonialNoticeTitle } from "../github-notice";

const NOTICE_BODY =
  "A testimonial is waiting under Testimonials in the admin console at https://ebatt.ai/admin-13. " +
  "Its words are kept there and not here, so a withdrawal removes them everywhere.";
const ID = "12345678-9abc-4def-8abc-1234567890ab";
const WORDS = "The battery sizing walked me through every factor.";
const NAME = "Sarah Khan";
const EMAIL = "sarah@example.invalid";

const ORIGINAL = {
  GITHUB_PAT: process.env.GITHUB_PAT,
  GITHUB_FEEDBACK_OWNER: process.env.GITHUB_FEEDBACK_OWNER,
  GITHUB_FEEDBACK_REPO: process.env.GITHUB_FEEDBACK_REPO,
};

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function setAll(pat: string | undefined, owner?: string, repo?: string): void {
  setEnv("GITHUB_PAT", pat);
  setEnv("GITHUB_FEEDBACK_OWNER", owner);
  setEnv("GITHUB_FEEDBACK_REPO", repo);
}

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 201): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [name, value] of Object.entries(ORIGINAL)) setEnv(name, value);
});

describe("openTestimonialNotice", () => {
  it("17: with no PAT returns not_configured and makes no request", async () => {
    setAll(undefined);

    await expect(openTestimonialNotice(ID)).resolves.toEqual({
      success: false,
      reason: "not_configured",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("18: uses the configured owner/repo and the PAT bearer header", async () => {
    setAll("ghp_test_token", "acme", "feedback");
    fetchMock.mockResolvedValueOnce(jsonResponse({ number: 42 }));

    await openTestimonialNotice(ID);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/acme/feedback/issues");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer ghp_test_token");
    expect(headers.Accept).toBe("application/vnd.github+json");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(headers["User-Agent"]).toBeTruthy();
  });

  it("18: falls back to the ebatt-ai/ebatt-feedback repository defaults", async () => {
    setAll("ghp_test_token");
    fetchMock.mockResolvedValueOnce(jsonResponse({ number: 1 }));

    await openTestimonialNotice(ID);

    expect((fetchMock.mock.calls[0] as [string, RequestInit])[0]).toBe(
      "https://api.github.com/repos/ebatt-ai/ebatt-feedback/issues",
    );
  });

  it("19: carries exactly the notice title, fixed body and label, with no words/name/email", async () => {
    setAll("ghp_test_token", "acme", "feedback");
    fetchMock.mockResolvedValueOnce(jsonResponse({ number: 7 }));

    await openTestimonialNotice(ID);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const raw = String(init.body);
    expect(JSON.parse(raw)).toEqual({
      title: "Testimonial 12345678 awaiting review",
      body: NOTICE_BODY,
      labels: ["type:testimonial"],
    });
    expect(testimonialNoticeTitle(ID)).toBe("Testimonial 12345678 awaiting review");
    for (const leaked of [WORDS, NAME, EMAIL]) expect(raw).not.toContain(leaked);
  });

  it("20: a 201 with a number succeeds; a non-2xx is http_error", async () => {
    setAll("ghp_test_token");

    fetchMock.mockResolvedValueOnce(jsonResponse({ number: 77 }));
    await expect(openTestimonialNotice(ID)).resolves.toEqual({ success: true, issueNumber: 77 });

    fetchMock.mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    await expect(openTestimonialNotice(ID)).resolves.toEqual({
      success: false,
      reason: "http_error",
    });
  });

  it("20: a non-number number is http_error", async () => {
    setAll("ghp_test_token");
    fetchMock.mockResolvedValueOnce(jsonResponse({ number: "77" }));

    await expect(openTestimonialNotice(ID)).resolves.toEqual({
      success: false,
      reason: "http_error",
    });
  });

  it("21: a non-JSON response and a thrown fetch are exceptions, never a rejection", async () => {
    setAll("ghp_test_token");

    fetchMock.mockResolvedValueOnce(new Response("not json", { status: 200 }));
    await expect(openTestimonialNotice(ID)).resolves.toEqual({
      success: false,
      reason: "exception",
    });

    fetchMock.mockRejectedValueOnce(new Error("network down"));
    await expect(openTestimonialNotice(ID)).resolves.toEqual({
      success: false,
      reason: "exception",
    });
  });
});
